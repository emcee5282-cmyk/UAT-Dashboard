// Agent app → Missing: the answer countdown (Settings → Agent App → Missing,
// migration 0070). Server only.
//
// Countdown length — per case type ('missing' | 'video'), 30 min–24 h, saved
// in missing_window_settings (no row = 2 h). Stamped on each case when it
// arrives (missing_cases.window_ms), so a change applies to new cases only.
//
// Wallet maintenance — per wallet type. Under maintenance = manual switch on,
// or now inside the one-time window [sched_start, sched_end). While it is,
// every waiting case of that wallet is frozen (paused_since set); when it
// ends, the paused time is added to the case (paused_ms) so it continues
// from where it stopped. A case arriving during maintenance starts frozen,
// so it gets its full countdown once maintenance ends.
//
// Transitions are applied lazily but at their EXACT times: before any read
// or write of cases, syncMissingMaintenance() replays every start/end that
// happened since the last sync (manual changes sync at save time; scheduled
// ones at their start/end instants). Between syncs the settings can't change
// (a save syncs first), so the replay is exact whenever it runs.
import { sql, type SQL } from 'drizzle-orm';
import { getDb } from '../db/client';
import { missingWalletMaintenance, missingWindowSettings } from '../db/schema';
import {
  MISSING_ANSWER_WINDOW_MS,
  MISSING_WALLET_TYPES,
  MISSING_WINDOW_DEFAULT_MINUTES,
  parseMissingWalletType,
  validMissingWindowMinutes,
  type MissingKind,
  type MissingWalletType,
} from '../missingCases';

type MaintRow = typeof missingWalletMaintenance.$inferSelect;
type Tx = Parameters<Parameters<ReturnType<typeof getDb>['transaction']>[0]>[0];

const LOCK_KEY = 70070; // pg_advisory_xact_lock: one sync / save at a time

// ---------- SQL pieces shared by every Missing query ----------

// The case's deadline (only meaningful while it is not paused).
export function missingDeadlineSql(a = 'm'): SQL {
  return sql.raw(`(${a}.created_at + ((coalesce(${a}.window_ms, ${MISSING_ANSWER_WINDOW_MS}) + ${a}.paused_ms) * interval '1 millisecond'))`);
}
// Waiting for an answer: unanswered and (paused, or before its deadline).
export function missingOpenSql(nowIso: string, a = 'm'): SQL {
  return sql`(${sql.raw(a)}.answer_status is null and (${sql.raw(a)}.paused_since is not null or ${missingDeadlineSql(a)} > ${nowIso}::timestamptz))`;
}
// No Response: unanswered, not paused, deadline passed.
export function missingNoResponseSql(nowIso: string, a = 'm'): SQL {
  return sql`(${sql.raw(a)}.answer_status is null and ${sql.raw(a)}.paused_since is null and ${missingDeadlineSql(a)} <= ${nowIso}::timestamptz)`;
}

// ---------- maintenance state ----------

function wanted(r: Pick<MaintRow, 'manualOn' | 'schedStart' | 'schedEnd'>, t: number): boolean {
  if (r.manualOn) return true;
  if (!r.schedStart || !r.schedEnd) return false;
  return r.schedStart.getTime() <= t && t < r.schedEnd.getTime();
}

// Every start (true) / end (false) since the row's last sync, in order.
function plan(r: MaintRow, now: number): { at: number; on: boolean }[] {
  const from = r.syncedAt.getTime();
  const points = [from];
  for (const d of [r.schedStart, r.schedEnd]) {
    const t = d?.getTime();
    if (t !== undefined && t > from && t <= now) points.push(t);
  }
  points.sort((x, y) => x - y);
  let state = r.activeSince !== null;
  const out: { at: number; on: boolean }[] = [];
  for (const t of points) {
    const w = wanted(r, t);
    if (w !== state) {
      out.push({ at: t, on: w });
      state = w;
    }
  }
  return out;
}

async function startPause(tx: Tx, wallet: string, at: Date) {
  const t = at.toISOString();
  await tx.execute(sql`
    update missing_cases m set paused_since = ${t}::timestamptz
    where m.wallet_type = ${wallet} and m.answer_status is null and m.paused_since is null
      and m.created_at <= ${t}::timestamptz and ${missingDeadlineSql('m')} > ${t}::timestamptz`);
}

async function endPause(tx: Tx, wallet: string, at: Date) {
  const t = at.toISOString();
  await tx.execute(sql`
    update missing_cases m
    set paused_ms = m.paused_ms + greatest(0, round(extract(epoch from (${t}::timestamptz - m.paused_since)) * 1000))::bigint,
        paused_since = null
    where m.wallet_type = ${wallet} and m.paused_since is not null`);
}

// Replays the transitions of every wallet row (inside the caller's lock).
async function replay(tx: Tx, now: Date) {
  const rows = await tx.select().from(missingWalletMaintenance);
  for (const r of rows) {
    const steps = plan(r, now.getTime());
    if (steps.length === 0) continue;
    let activeSince = r.activeSince;
    for (const s of steps) {
      const at = new Date(s.at);
      if (s.on) {
        await startPause(tx, r.walletType, at);
        activeSince = at;
      } else {
        await endPause(tx, r.walletType, at);
        activeSince = null;
      }
    }
    await tx.execute(sql`
      update missing_wallet_maintenance set active_since = ${activeSince ? activeSince.toISOString() : null}::timestamptz, synced_at = ${now.toISOString()}::timestamptz
      where wallet_type = ${r.walletType}`);
  }
}

/**
 * Brings every case's pause state up to `now`. Cheap when nothing changed
 * (one read of ≤ 4 rows, no lock). Call before reading or writing cases.
 */
export async function syncMissingMaintenance(now = new Date()): Promise<void> {
  const db = getDb();
  const rows = await db.select().from(missingWalletMaintenance);
  if (!rows.some((r) => plan(r, now.getTime()).length > 0)) return;
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${LOCK_KEY})`);
    await replay(tx, now);
  });
}

/** Wallets under maintenance right now (call after syncMissingMaintenance). */
export async function maintenanceWalletsNow(): Promise<MissingWalletType[]> {
  const rows = await getDb().select({ w: missingWalletMaintenance.walletType, a: missingWalletMaintenance.activeSince }).from(missingWalletMaintenance);
  return MISSING_WALLET_TYPES.filter((w) => rows.some((r) => r.w === w && r.a !== null));
}

/** For a case arriving now: its countdown length + whether it starts frozen
 * (its wallet is under maintenance → paused from its own created_at). Call
 * after syncMissingMaintenance(). */
export async function newCaseTimer(kind: MissingKind, wallet: MissingWalletType | null): Promise<{ windowMs: number; paused: boolean }> {
  const db = getDb();
  const [win] = await db.select({ m: missingWindowSettings.windowMinutes }).from(missingWindowSettings).where(sql`${missingWindowSettings.kind} = ${kind}`);
  const windowMs = (win?.m ?? MISSING_WINDOW_DEFAULT_MINUTES) * 60_000;
  if (!wallet) return { windowMs, paused: false };
  const [m] = await db.select({ a: missingWalletMaintenance.activeSince }).from(missingWalletMaintenance).where(sql`${missingWalletMaintenance.walletType} = ${wallet}`);
  return { windowMs, paused: !!m?.a };
}

// ---------- Settings → Agent App → Missing ----------

export type MissingTimerSettings = {
  windows: { kind: MissingKind; minutes: number; updatedAt: string | null; updatedByName: string | null }[];
  wallets: {
    walletType: MissingWalletType;
    manualOn: boolean;
    schedStart: string | null;
    schedEnd: string | null;
    active: boolean; // under maintenance right now
    updatedAt: string | null;
    updatedByName: string | null;
  }[];
};

export async function getMissingTimerSettings(): Promise<MissingTimerSettings> {
  await syncMissingMaintenance();
  const db = getDb();
  const win = await db.execute(sql`select s.kind, s.window_minutes, s.updated_at, u.name, u.username from missing_window_settings s left join users u on u.id = s.updated_by`);
  const mnt = await db.execute(sql`select w.*, u.name, u.username from missing_wallet_maintenance w left join users u on u.id = w.updated_by`);
  const wr = win.rows as { kind: string; window_minutes: number; updated_at: string | Date; name: string | null; username: string | null }[];
  const mr = mnt.rows as {
    wallet_type: string;
    manual_on: boolean;
    sched_start: string | Date | null;
    sched_end: string | Date | null;
    active_since: string | Date | null;
    updated_at: string | Date;
    name: string | null;
    username: string | null;
  }[];
  const iso = (v: string | Date | null) => (v ? new Date(v).toISOString() : null);
  return {
    windows: (['missing', 'video'] as const).map((kind) => {
      const r = wr.find((x) => x.kind === kind);
      return { kind, minutes: r ? Number(r.window_minutes) : MISSING_WINDOW_DEFAULT_MINUTES, updatedAt: iso(r?.updated_at ?? null), updatedByName: r ? r.name || r.username : null };
    }),
    wallets: MISSING_WALLET_TYPES.map((walletType) => {
      const r = mr.find((x) => x.wallet_type === walletType);
      return {
        walletType,
        manualOn: !!r?.manual_on,
        schedStart: iso(r?.sched_start ?? null),
        schedEnd: iso(r?.sched_end ?? null),
        active: !!r?.active_since,
        updatedAt: iso(r?.updated_at ?? null),
        updatedByName: r ? r.name || r.username : null,
      };
    }),
  };
}

/** Countdown length for new cases of one type. Returns an error message or null. */
export async function saveMissingWindow(kind: unknown, minutes: unknown, userId: number): Promise<string | null> {
  if (kind !== 'missing' && kind !== 'video') return 'Unknown case type.';
  if (!validMissingWindowMinutes(minutes)) return 'Choose between 30 minutes and 24 hours, in 30-minute steps.';
  await getDb().execute(sql`
    insert into missing_window_settings (kind, window_minutes, updated_by, updated_at) values (${kind}, ${minutes}, ${userId}, now())
    on conflict (kind) do update set window_minutes = excluded.window_minutes, updated_by = excluded.updated_by, updated_at = now()`);
  return null;
}

/**
 * Maintenance for one wallet: manual switch + optional one-time window
 * (both ends or neither; end after start). Replays everything up to now under
 * the OLD settings first, then applies the new ones from this instant.
 */
export async function saveMissingMaintenance(
  wallet: unknown,
  input: { manualOn: unknown; schedStart: unknown; schedEnd: unknown },
  userId: number
): Promise<string | null> {
  const w = parseMissingWalletType(wallet);
  if (!w) return 'Unknown wallet.';
  if (typeof input.manualOn !== 'boolean') return 'Invalid request.';
  const parse = (v: unknown): Date | null | 'bad' => {
    if (v === null || v === undefined || v === '') return null;
    if (typeof v !== 'string') return 'bad';
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? 'bad' : d;
  };
  const s = parse(input.schedStart);
  const e = parse(input.schedEnd);
  if (s === 'bad' || e === 'bad') return 'Invalid date or time.';
  if ((s === null) !== (e === null)) return 'Set both the start and the end, or neither.';
  if (s && e && e.getTime() <= s.getTime()) return 'The end must be after the start.';

  const now = new Date();
  await getDb().transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${LOCK_KEY})`);
    await replay(tx, now); // up to now, under the old settings
    await tx.execute(sql`
      insert into missing_wallet_maintenance (wallet_type, manual_on, sched_start, sched_end, synced_at, updated_by, updated_at)
      values (${w}, ${input.manualOn}, ${s ? s.toISOString() : null}::timestamptz, ${e ? e.toISOString() : null}::timestamptz, ${now.toISOString()}::timestamptz, ${userId}, now())
      on conflict (wallet_type) do update set manual_on = excluded.manual_on, sched_start = excluded.sched_start, sched_end = excluded.sched_end,
        synced_at = excluded.synced_at, updated_by = excluded.updated_by, updated_at = now()`);
    await replay(tx, now); // the new settings, from this instant
  });
  return null;
}
