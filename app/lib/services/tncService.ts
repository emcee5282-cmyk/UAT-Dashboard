// Terms & conditions — DB side (tables: migration 0072, rules: app/lib/tnc.ts).
// - Published versions are never edited; publish() inserts version max+1 as
//   the only active row (old one → inactive) and removes the draft, in one
//   transaction under an advisory lock (two publishes can't race).
// - The draft is one row with version NULL; saveDraft() upserts it.
// - acceptActive() reads the active version ON THE SERVER (never one sent by
//   the client) and inserts with ON CONFLICT DO NOTHING (idempotent).
// - requireTncAccepted() is the server-side Balance gate.
import { NextResponse } from 'next/server';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { getDb } from '@/app/lib/db/client';
import { tncAcceptances, tncVersions } from '@/app/lib/db/schema';
import { TNC_REQUIRED, needsTncAccept, type AgentTnc, type TncFields } from '@/app/lib/tnc';

const LOCK_KEY = 72072; // pg_advisory_xact_lock: one publish / draft save at a time

export type ActiveTnc = { version: number; content: string; contentBn: string | null; summary: string | null; summaryBn: string | null; publishedAt: Date };

const TEXT_COLS = { content: tncVersions.content, contentBn: tncVersions.contentBn, summary: tncVersions.summary, summaryBn: tncVersions.summaryBn };
// Empty strings are stored as NULL (= not written).
const nul = (v: string) => (v.trim() ? v : null);
const textValues = (f: TncFields) => ({ content: f.content, contentBn: nul(f.contentBn), summary: nul(f.summary), summaryBn: nul(f.summaryBn) });

export async function getActiveTnc(): Promise<ActiveTnc | null> {
  const [row] = await getDb()
    .select({ version: tncVersions.version, ...TEXT_COLS, publishedAt: tncVersions.publishedAt })
    .from(tncVersions)
    .where(eq(tncVersions.active, true))
    .limit(1);
  return row && row.version != null && row.publishedAt ? { ...row, version: row.version, publishedAt: row.publishedAt } : null;
}

export type TncDraft = { content: string; contentBn: string | null; summary: string | null; summaryBn: string | null; savedAt: Date };
export async function getDraft(): Promise<TncDraft | null> {
  const [row] = await getDb()
    .select({ ...TEXT_COLS, savedAt: tncVersions.createdAt })
    .from(tncVersions)
    .where(isNull(tncVersions.version))
    .limit(1);
  return row ?? null;
}

export async function listPublished(limit = 20) {
  return getDb()
    .select({ version: tncVersions.version, publishedAt: tncVersions.publishedAt, active: tncVersions.active })
    .from(tncVersions)
    .where(sql`${tncVersions.version} is not null`)
    .orderBy(desc(tncVersions.version))
    .limit(limit);
}

export async function saveDraft(fields: TncFields, userId: number): Promise<void> {
  await getDb().transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${LOCK_KEY})`);
    const updated = await tx
      .update(tncVersions)
      .set({ ...textValues(fields), createdBy: userId, createdAt: new Date() })
      .where(isNull(tncVersions.version))
      .returning({ id: tncVersions.id });
    if (!updated.length) await tx.insert(tncVersions).values({ ...textValues(fields), createdBy: userId, active: false });
  });
}

export async function publish(fields: TncFields, userId: number): Promise<number> {
  return getDb().transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${LOCK_KEY})`);
    const res = await tx.execute(sql`select coalesce(max(version), 0)::int + 1 as next from tnc_versions`);
    const next = Number((res.rows[0] as { next: number }).next);
    await tx.update(tncVersions).set({ active: false }).where(eq(tncVersions.active, true));
    await tx.insert(tncVersions).values({ version: next, ...textValues(fields), active: true, createdBy: userId, publishedAt: new Date() });
    await tx.delete(tncVersions).where(isNull(tncVersions.version));
    return next;
  });
}

export async function getAgentTnc(userId: number): Promise<AgentTnc> {
  const active = await getActiveTnc();
  if (!active) return { version: null, content: '', contentBn: null, summary: null, summaryBn: null, publishedAt: null, accepted: true };
  const [row] = await getDb()
    .select({ v: tncAcceptances.version })
    .from(tncAcceptances)
    .where(and(eq(tncAcceptances.userId, userId), eq(tncAcceptances.version, active.version)))
    .limit(1);
  return {
    version: active.version,
    content: active.content,
    contentBn: active.contentBn,
    summary: active.summary,
    summaryBn: active.summaryBn,
    publishedAt: active.publishedAt.toISOString(),
    accepted: !needsTncAccept(active.version, row ? [row.v] : []),
  };
}

// Returns the active version (null when nothing is published) and whether this
// call added the row (false = already accepted before; nothing changed).
export async function acceptActive(userId: number): Promise<{ version: number | null; inserted: boolean }> {
  const active = await getActiveTnc();
  if (!active) return { version: null, inserted: false };
  const rows = await getDb()
    .insert(tncAcceptances)
    .values({ userId, version: active.version })
    .onConflictDoNothing()
    .returning({ v: tncAcceptances.version });
  return { version: active.version, inserted: rows.length > 0 };
}

// Server-side Balance gate: 403 tnc_required until the active version is accepted.
export async function requireTncAccepted(userId: number): Promise<NextResponse | null> {
  const tnc = await getAgentTnc(userId);
  if (tnc.accepted) return null;
  return NextResponse.json({ error: TNC_REQUIRED, version: tnc.version }, { status: 403 });
}
