// GET /api/tickets paging mode — leader only (agent app). Additive: used
// only when the request has ?limit= or ?since=; without them the route's
// original full-list response is unchanged.
//
// Order: latest activity first = the newest message the leader can see
// (LEADER_HIDDEN_KINDS excluded, so staff-only events never move or leak a
// ticket), else created time; ties by id. Cursor = opaque
// "<activity µs>_<id>" (microseconds, so no row is skipped or repeated).
//
// Params: limit (1–100) · cursor · status (pending|ongoing|settled|
// rejected|closed_no_response; ongoing includes waiting_on_leader) ·
// q (ticket id "#07"/"7", type/issue name, request amount, last message) ·
// since=<ISO> (tickets with visible activity or a row change after it, for in-place
// updates; 10 s overlap so a slow-committing message is never missed).
// Response: { tickets (same row shape as the full list), nextCursor,
// counts (totals ignoring status/q), unreadCount, serverTime }.
import { sql, type SQL } from 'drizzle-orm';
import { getDb } from '@/app/lib/db/client';
import { isRequestTitle } from '@/app/lib/leaderRequests';
import { LEADER_HIDDEN_KINDS, leaderFacingMessageText, leaderFacingStatus } from '@/app/lib/ticketKinds';

const STATUSES = ['pending', 'ongoing', 'settled', 'rejected', 'closed_no_response'] as const;
type LeaderStatus = (typeof STATUSES)[number];

// English type names the old client-side search matched.
const TITLE_NAMES: Record<string, string> = {
  agent_concern: 'agent concern',
  shop_replacement: 'shop replacement',
  adding_new_account: 'adding new account',
  topup_request: 'top-up topup request',
  settlement_request: 'settlement request',
};

const hidden = sql.join([...LEADER_HIDDEN_KINDS].map((k) => sql`${k}`), sql`, `);
const VISIBLE = sql`(m.kind IS NULL OR m.kind NOT IN (${hidden}))`;

type Raw = Record<string, unknown>;
const rowsOf = (r: unknown): Raw[] => ((r as { rows?: Raw[] }).rows ?? (r as Raw[]));

export function isPagingRequest(sp: URLSearchParams) {
  return sp.has('limit') || sp.has('since');
}

export async function leaderTicketsPage(userId: number, sp: URLSearchParams) {
  const db = getDb();
  const limit = Math.min(100, Math.max(1, Number(sp.get('limit')) || 30));
  const statusParam = sp.get('status') as LeaderStatus | null;
  const status = statusParam && (STATUSES as readonly string[]).includes(statusParam) ? statusParam : null;
  const q = (sp.get('q') ?? '').trim().toLowerCase().slice(0, 100);
  const sinceRaw = sp.get('since');
  const since = sinceRaw && !Number.isNaN(Date.parse(sinceRaw)) ? new Date(sinceRaw).toISOString() : null;
  const [cUs, cId] = (sp.get('cursor') ?? '').split('_');
  const cursor = /^\d+$/.test(cUs ?? '') && /^\d+$/.test(cId ?? '') ? { us: cUs, id: Number(cId) } : null;

  const where: SQL[] = [];
  if (status) where.push(status === 'ongoing' ? sql`b.status IN ('ongoing', 'waiting_on_leader')` : sql`b.status = ${status}`);
  // Changed = new visible activity, or the ticket row itself changed (status,
  // staff "Urgent" — tickets.updated_at); the client keeps the latter in place.
  if (since) where.push(sql`(b.activity_at > (${since}::timestamptz - interval '10 seconds') OR b.updated_at > (${since}::timestamptz - interval '10 seconds'))`);
  if (cursor) where.push(sql`(b.activity_us, b.id) < (${cursor.us}::bigint, ${cursor.id})`);
  if (q) {
    const like = `%${q}%`;
    const digits = q.replace(/^#/, '');
    const titles = Object.entries(TITLE_NAMES)
      .filter(([, name]) => name.includes(q))
      .map(([t]) => t);
    const ors: SQL[] = [sql`lower(coalesce(b.issue_type, '')) LIKE ${like}`, sql`lower(coalesce(b.last_text, '')) LIKE ${like}`, sql`coalesce(b.request_amount::text, '') LIKE ${like}`];
    if (/^\d+$/.test(digits)) ors.push(sql`b.id = ${Number(digits)}`);
    if (titles.length) ors.push(sql`b.title::text IN (${sql.join(titles.map((t) => sql`${t}`), sql`, `)})`);
    where.push(sql`(${sql.join(ors, sql` OR `)})`);
  }
  const whereSql = where.length ? sql`WHERE ${sql.join(where, sql` AND `)}` : sql``;

  // Page of ids, ordered by latest visible activity.
  const pageRows = rowsOf(
    await db.execute(sql`
      WITH b AS (
        SELECT t.id, t.status, t.title, t.issue_type, t.request_amount,
               coalesce(lm.created_at, t.created_at) AS activity_at, t.updated_at,
               (extract(epoch FROM coalesce(lm.created_at, t.created_at)) * 1000000)::bigint AS activity_us,
               lm.message AS last_text
        FROM tickets t
        LEFT JOIN LATERAL (
          SELECT m.created_at, m.message FROM ticket_messages m
          WHERE m.ticket_id = t.id AND ${VISIBLE}
          ORDER BY m.id DESC LIMIT 1
        ) lm ON true
        WHERE t.created_by = ${userId}
      )
      SELECT b.id, b.activity_us::text AS activity_us FROM b
      ${whereSql}
      ORDER BY b.activity_us DESC, b.id DESC
      LIMIT ${limit + 1}`)
  );
  const more = pageRows.length > limit;
  const page = pageRows.slice(0, limit);
  const ids = page.map((r) => Number(r.id));
  const last = page[page.length - 1];
  const nextCursor = more && last ? `${last.activity_us}_${last.id}` : null;

  // Totals (chips), unread (bell) and the server clock (next `since`).
  const [countRows, unreadRows, nowRows] = await Promise.all([
    db.execute(sql`SELECT status::text AS status, count(*)::int AS n FROM tickets WHERE created_by = ${userId} GROUP BY status`),
    db.execute(sql`
      SELECT count(*)::int AS n FROM tickets t
      LEFT JOIN ticket_reads r ON r.ticket_id = t.id AND r.user_id = ${userId}
      WHERE t.created_by = ${userId}
        AND coalesce((SELECT max(m.id) FROM ticket_messages m WHERE m.ticket_id = t.id AND m.sender_role <> 'leader' AND ${VISIBLE}), 0)
            > coalesce(r.last_read_message_id, 0)`),
    db.execute(sql`SELECT now() AS now`),
  ]);
  const counts: Record<'all' | LeaderStatus, number> = { all: 0, pending: 0, ongoing: 0, settled: 0, rejected: 0, closed_no_response: 0 };
  for (const r of rowsOf(countRows)) {
    const s = leaderFacingStatus(String(r.status)) as LeaderStatus;
    counts.all += Number(r.n);
    if (s in counts) counts[s] += Number(r.n);
  }
  const unreadCount = Number(rowsOf(unreadRows)[0]?.n ?? 0);
  const serverTime = new Date(String(rowsOf(nowRows)[0]?.now)).toISOString();

  if (!ids.length) return { tickets: [], nextCursor: null, counts, unreadCount, serverTime };

  // Rows for this page only: ticket, its latest visible message, newest
  // message from the other side vs. the leader's read pointer.
  const idList = sql.join(ids.map((i) => sql`${i}`), sql`, `);
  const [ticketRows, latestRows, otherRows, readRows] = await Promise.all([
    db.execute(sql`SELECT * FROM tickets WHERE id IN (${idList})`),
    db.execute(sql`
      SELECT DISTINCT ON (m.ticket_id) m.ticket_id, m.id, m.sender_role, m.created_at, m.message, m.kind
      FROM ticket_messages m WHERE m.ticket_id IN (${idList}) AND ${VISIBLE}
      ORDER BY m.ticket_id, m.id DESC`),
    db.execute(sql`
      SELECT m.ticket_id, max(m.id) AS id FROM ticket_messages m
      WHERE m.ticket_id IN (${idList}) AND m.sender_role <> 'leader' AND ${VISIBLE}
      GROUP BY m.ticket_id`),
    db.execute(sql`SELECT ticket_id, last_read_message_id FROM ticket_reads WHERE user_id = ${userId} AND ticket_id IN (${idList})`),
  ]);
  const latest = new Map(rowsOf(latestRows).map((m) => [Number(m.ticket_id), m]));
  const other = new Map(rowsOf(otherRows).map((m) => [Number(m.ticket_id), Number(m.id)]));
  const reads = new Map(rowsOf(readRows).map((r) => [Number(r.ticket_id), Number(r.last_read_message_id ?? 0)]));
  const byId = new Map(rowsOf(ticketRows).map((t) => [Number(t.id), t]));

  // Request tickets show their single shop's code (same as the full list).
  const shopIdOf = (t: Raw) => (Array.isArray(t.shop_ids) ? Number((t.shop_ids as number[])[0]) : null);
  const codeIds = [...new Set(ids.map((i) => byId.get(i)!).filter((t) => isRequestTitle(String(t.title))).map(shopIdOf).filter((x): x is number => x != null))];
  const codeById = new Map(
    codeIds.length
      ? rowsOf(await db.execute(sql`SELECT id, agent_code FROM agents WHERE id IN (${sql.join(codeIds.map((c) => sql`${c}`), sql`, `)})`)).map((a) => [Number(a.id), String(a.agent_code)])
      : []
  );

  const iso = (v: unknown) => (v == null ? null : new Date(v as string).toISOString());
  const tickets = ids.map((id) => {
    const t = byId.get(id)!;
    const lm = latest.get(id);
    // Same leader-safe fields as the full list (no assignee, waiting timers
    // or team read pointers), camelCased like drizzle's select.
    return {
      id,
      title: t.title,
      issueType: t.issue_type ?? null,
      agentIds: t.agent_ids ?? null,
      shopIds: t.shop_ids ?? null,
      dailyLimit: t.daily_limit ?? null,
      limitDuration: t.limit_duration ?? null,
      numShops: t.num_shops ?? null,
      requestAmount: t.request_amount ?? null,
      requestWallet: t.request_wallet ?? null,
      details: t.details ?? null,
      status: leaderFacingStatus(String(t.status)),
      priority: t.priority,
      prioritySource: t.priority_source ?? null,
      // Staff "Urgent — reply needed" (migration 0058); who set it stays staff-only.
      replyUrgentAt: iso(t.reply_urgent_at),
      createdBy: t.created_by,
      createdAt: iso(t.created_at),
      updatedAt: iso(t.updated_at),
      lastViewedAt: iso(t.last_viewed_at),
      staffLastViewedAt: iso(t.staff_last_viewed_at),
      requestShopCode: isRequestTitle(String(t.title)) ? (codeById.get(shopIdOf(t) ?? -1) ?? null) : null,
      hasUnread: (other.get(id) ?? 0) > (reads.get(id) ?? 0),
      lastMessageAt: lm ? iso(lm.created_at) : null,
      lastMessageId: lm ? Number(lm.id) : null,
      lastMessageText: lm ? leaderFacingMessageText((lm.kind as string | null) ?? null, String(lm.message)) : null,
      lastMessageSenderRole: lm ? lm.sender_role : null,
    };
  });

  return { tickets, nextCursor, counts, unreadCount, serverTime };
}
