// Agent app → Missing PIN, server side (migration 0063).
//
// - One argon2id hash per user account (missing_pins), via the same hasher as
//   passwords. The plain PIN only ever exists in the POST body; it is never
//   stored, logged, audited or returned, and the hash never leaves the server.
// - A correct PIN stamps sessions.missing_unlocked_at on the CURRENT session
//   only. A new login = a new session row = PIN asked again.
// - Wrong PINs: 1-4 → tries left; 5th → locked 3 min; after that every wrong
//   PIN locks again for 3 min longer than the last (6, 9, 12 …). Correct PIN
//   resets everything. The lock is per account and survives logout/login; it
//   only blocks Missing, never the rest of the app.
// - Every Missing data route calls requireMissingUnlocked() and answers
//   403 {"error":"pin_required"} until the session is unlocked.
import { NextResponse } from 'next/server';
import { and, eq, isNull } from 'drizzle-orm';
import { getDb } from '@/app/lib/db/client';
import { missingPins, sessions } from '@/app/lib/db/schema';
import { hashPassword, verifyPassword } from '@/app/lib/auth/password';
import type { SessionPayload } from '@/app/lib/auth/session';
import { MISSING_PIN_LOCK_STEP_MS, MISSING_PIN_MAX_TRIES, PIN_REQUIRED, type MissingPinStatus } from '@/app/lib/missingPin';

type PinRow = typeof missingPins.$inferSelect;

function triesLeft(row: PinRow | undefined): number {
  if (!row) return MISSING_PIN_MAX_TRIES;
  if (row.lockCount > 0) return 0;
  return Math.max(0, MISSING_PIN_MAX_TRIES - row.failedTries);
}

const lockedUntilOf = (row: PinRow | undefined, now: Date) => (row?.lockedUntil && row.lockedUntil > now ? row.lockedUntil : null);

async function sessionUnlocked(sessionId: number): Promise<boolean> {
  const [s] = await getDb().select({ at: sessions.missingUnlockedAt }).from(sessions).where(eq(sessions.id, sessionId)).limit(1);
  return !!s?.at;
}

async function unlockSession(sessionId: number, now: Date) {
  await getDb().update(sessions).set({ missingUnlockedAt: now }).where(eq(sessions.id, sessionId));
}

export async function getPinStatus(session: SessionPayload): Promise<MissingPinStatus> {
  const now = new Date();
  const [row] = await getDb().select().from(missingPins).where(eq(missingPins.userId, session.userId)).limit(1);
  const until = lockedUntilOf(row, now);
  return {
    hasPin: !!row,
    // A PIN reset by an admin deletes the row, so an older unlock no longer counts.
    unlocked: !!row && (await sessionUnlocked(session.sessionId)),
    triesLeft: triesLeft(row),
    lockCount: row?.lockCount ?? 0,
    lockedUntil: until ? until.toISOString() : null,
    now: now.toISOString(),
  };
}

// Caller has checked shape + weak rule. Returns false if a PIN already exists.
export async function setPin(session: SessionPayload, pin: string): Promise<boolean> {
  const now = new Date();
  const hash = await hashPassword(pin);
  const inserted = await getDb()
    .insert(missingPins)
    .values({ userId: session.userId, pinHash: hash, createdAt: now, updatedAt: now })
    .onConflictDoNothing({ target: missingPins.userId })
    .returning({ userId: missingPins.userId });
  if (!inserted.length) return false;
  await unlockSession(session.sessionId, now);
  return true;
}

export type VerifyResult =
  | { kind: 'ok' }
  | { kind: 'no_pin' }
  | { kind: 'wrong'; triesLeft: number }
  | { kind: 'locked'; lockedUntil: Date; justLocked: boolean; lockCount: number };

// Row-locked so two quick tries can't both slip past the counter.
export async function verifyPin(session: SessionPayload, pin: string): Promise<VerifyResult> {
  const db = getDb();
  return db.transaction(async (tx) => {
    const now = new Date();
    const [row] = await tx.select().from(missingPins).where(eq(missingPins.userId, session.userId)).for('update').limit(1);
    if (!row) return { kind: 'no_pin' } as const;
    const until = lockedUntilOf(row, now);
    // Locked: answer without checking the PIN at all.
    if (until) return { kind: 'locked', lockedUntil: until, justLocked: false, lockCount: row.lockCount } as const;

    if (await verifyPassword(pin, row.pinHash)) {
      await tx.update(missingPins).set({ failedTries: 0, lockCount: 0, lockedUntil: null, updatedAt: now }).where(eq(missingPins.userId, session.userId));
      await tx.update(sessions).set({ missingUnlockedAt: now }).where(eq(sessions.id, session.sessionId));
      return { kind: 'ok' } as const;
    }

    const tries = row.failedTries + 1;
    if (row.lockCount > 0 || tries >= MISSING_PIN_MAX_TRIES) {
      const lockCount = row.lockCount + 1;
      const lockedUntil = new Date(now.getTime() + lockCount * MISSING_PIN_LOCK_STEP_MS);
      await tx.update(missingPins).set({ failedTries: MISSING_PIN_MAX_TRIES, lockCount, lockedUntil, updatedAt: now }).where(eq(missingPins.userId, session.userId));
      return { kind: 'locked', lockedUntil, justLocked: true, lockCount } as const;
    }
    await tx.update(missingPins).set({ failedTries: tries, updatedAt: now }).where(eq(missingPins.userId, session.userId));
    return { kind: 'wrong', triesLeft: MISSING_PIN_MAX_TRIES - tries } as const;
  });
}

// Admin reset: drop the PIN (and its tries/lock) and every session's unlock,
// so the next open of Missing asks to create a new PIN.
export async function resetPin(userId: number): Promise<boolean> {
  const db = getDb();
  const gone = await db.delete(missingPins).where(eq(missingPins.userId, userId)).returning({ userId: missingPins.userId });
  await db.update(sessions).set({ missingUnlockedAt: null }).where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));
  return gone.length > 0;
}

// Gate for every Missing data route (list, counts, answer).
export async function requireMissingUnlocked(session: SessionPayload): Promise<NextResponse | null> {
  const db = getDb();
  const [row] = await db
    .select({ at: sessions.missingUnlockedAt, has: missingPins.userId })
    .from(sessions)
    .leftJoin(missingPins, eq(missingPins.userId, sessions.userId))
    .where(eq(sessions.id, session.sessionId))
    .limit(1);
  if (row?.at && row.has) return null;
  return NextResponse.json({ error: PIN_REQUIRED }, { status: 403, headers: { 'Cache-Control': 'no-store' } });
}
