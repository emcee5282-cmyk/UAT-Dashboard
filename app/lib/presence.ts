import { and, desc, eq, isNotNull, sql } from 'drizzle-orm';
import { getDb } from '@/app/lib/db/client';
import { users } from '@/app/lib/db/schema';

// Online presence (users.last_active_at, migration 0056). Separate from
// users.status (account Active/Deactivated) and from sessions.last_active_at
// (the 2-hour idle-logout clock — the heartbeat is sent as a background
// request so it never keeps a login alive).
//
// Written by the client heartbeat (app/components/PresenceHeartbeat.tsx),
// sending a ticket message, and opening a ticket. Online = active within
// ONLINE_WINDOW_MS (no realtime socket in this app).

export const ONLINE_WINDOW_MS = 2 * 60 * 1000;
// Repeat touches inside this window are skipped (no write per click).
const TOUCH_MIN_GAP_SECONDS = 20;

export async function touchPresence(userId: number) {
  await getDb().execute(sql`
    UPDATE users SET last_active_at = now()
    WHERE id = ${userId}
      AND (last_active_at IS NULL OR last_active_at < now() - make_interval(secs => ${TOUCH_MIN_GAP_SECONDS}))
  `);
}

// Fire-and-forget variant for request handlers — presence must never fail
// or slow down the real action.
export function touchPresenceSoon(userId: number) {
  touchPresence(userId).catch(() => {});
}

export type Presence = {
  // ISO time of the most recent activity in the group, null = never.
  lastActiveAt: string | null;
  online: boolean;
  // Username of the account that was most recently active (tooltip).
  via: string | null;
};

// A leader group = every active leader account sharing the same leaders row
// (e.g. JAVED has more than one login). The group is online if any account
// is; otherwise it shows the most recent time across them. A user with no
// leader link — or a sub agent (role 'agent'; its ticket is its own) —
// stands alone.
export async function leaderGroupPresence(userId: number): Promise<Presence> {
  const db = getDb();
  const [me] = await db
    .select({ leaderId: users.leaderId, role: users.role, username: users.username, lastActiveAt: users.lastActiveAt })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!me) return { lastActiveAt: null, online: false, via: null };

  let row: { username: string; lastActiveAt: Date | null } | undefined = me;
  if (me.leaderId != null && me.role !== 'agent') {
    const [best] = await db
      .select({ username: users.username, lastActiveAt: users.lastActiveAt })
      .from(users)
      .where(and(eq(users.leaderId, me.leaderId), eq(users.role, 'leader'), eq(users.status, 'active'), isNotNull(users.lastActiveAt)))
      .orderBy(desc(users.lastActiveAt))
      .limit(1);
    // No active account in the group has ever been seen → fall back to the
    // ticket's own submitter (may itself be null = "Not active yet").
    row = best ?? me;
  }
  const at = row.lastActiveAt;
  return {
    lastActiveAt: at ? at.toISOString() : null,
    online: !!at && Date.now() - at.getTime() <= ONLINE_WINDOW_MS,
    via: at ? row.username : null,
  };
}
