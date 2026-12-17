// Leader portal → Missing: the signed-in leader's cases of the last
// MISSING_HISTORY_DAYS days, PAGED by the server — 30 at a time, never the
// whole list. Scoped ONLY by getAgentScope (a sub agent: its families' shops).
//
//   ?tab=     all | missing | vdo   open cases (unanswered, inside their countdown — or paused)
//             nr                    No Response (unanswered, countdown over)
//             hist                  History = answered + No Response
//   ?f=       hist: received | not | nr   (open tabs / nr: cashout | send — old pages)
//   ?method=  cashout | send  (every tab)
//   ?wallet=  nagad | bkash | rocket | upay
//   ?q=       shop, reference or wallet (Nagad / bKash / Rocket / Upay)
//   ?cursor=  nextCursor of the previous page (keyset, so new cases arriving
//             in between never duplicate or skip a card)
//   ?export=1 every matching case (≤ MISSING_EXPORT_MAX) for the Excel export
//
// Order: open tabs + nr = oldest first (new posts land at the bottom);
// hist = newest close first (answer time, or expiry for No Response).
// The first page (no cursor) also carries the totals over every match and the
// leader's highest case id. `now` is the server clock so the page's timers
// don't depend on the phone's clock. answer.answeredBy = username.
// Countdown per case (window / paused time / paused since) + the wallets under
// maintenance now: app/lib/services/missingTimerService.ts (synced first).
import { NextRequest, NextResponse } from 'next/server';
import { sql, type SQL } from 'drizzle-orm';
import { getDb } from '@/app/lib/db/client';
import { authorizeApi } from '@/app/lib/auth/guard';
import { filterByScope, getAgentScope } from '@/app/lib/auth/agentScope';
import { requireMissingUnlocked } from '@/app/lib/services/missingPinService';
import {
  maintenanceWalletsNow,
  missingDeadlineSql,
  missingNoResponseSql,
  missingOpenSql,
  syncMissingMaintenance,
} from '@/app/lib/services/missingTimerService';
import {
  MISSING_ANSWER_WINDOW_MS,
  MISSING_EXPORT_MAX,
  MISSING_HISTORY_DAYS,
  MISSING_PAGE_SIZE,
  MISSING_TABS,
  parseMissingWalletType,
  type MissingAnswerStatus,
  type MissingCaseDto,
  type MissingKind,
  type MissingListResponse,
  type MissingMethod,
  type MissingTab,
} from '@/app/lib/missingCases';

type Row = {
  id: number;
  shop_name: string;
  reference: string;
  amount: string;
  method: string;
  kind: string;
  wallet_type: string | null;
  proof_url: string;
  created_at: string | Date;
  answer_status: string | null;
  answer_reason: string | null;
  correct_reference: string | null;
  remark: string | null;
  answered_at: string | Date | null;
  answered_by: string | null;
  window_ms: number | null;
  paused_ms: string | number;
  paused_since: string | Date | null;
  sk: string; // sort key as Postgres text (full microsecond precision)
};

const iso = (v: string | Date) => new Date(v).toISOString();

export async function GET(request: NextRequest) {
  const auth = await authorizeApi(request, ['tickets.raise']);
  if (auth instanceof NextResponse) return auth;
  const { session } = auth;
  const scope = getAgentScope(session);
  if (!scope) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const locked = await requireMissingUnlocked(session);
  if (locked) return locked;

  const p = request.nextUrl.searchParams;
  const tabRaw = p.get('tab') ?? 'all';
  const tab: MissingTab = (MISSING_TABS as readonly string[]).includes(tabRaw) ? (tabRaw as MissingTab) : 'all';
  const f = p.get('f') ?? 'all';
  const q = (p.get('q') ?? '').trim().slice(0, 100);
  const isExport = p.get('export') === '1';
  const cursor = isExport ? null : parseCursor(p.get('cursor'));

  const db = getDb();
  const nowDate = new Date();
  await syncMissingMaintenance(nowDate);
  const nowMs = nowDate.getTime();
  const nowIso = nowDate.toISOString();
  const since = new Date(nowMs - MISSING_HISTORY_DAYS * 86400000).toISOString();

  // Leader scope. A sub agent's families are matched with the same JS rule
  // as everywhere else (getShopGroup), so pick its case ids first (cheap:
  // id + shop only, one leader, 30 days) and page over those.
  const base: SQL[] = [sql`m.leader_id = ${scope.leaderId}`, sql`m.created_at > ${since}::timestamptz`];
  if (scope.families !== null) {
    const res = await db.execute(sql`select id, shop_name from missing_cases m where ${sql.join(base, sql` and `)}`);
    const ids = filterByScope(scope, res.rows as { id: number; shop_name: string }[], (r) => r.shop_name).map((r) => Number(r.id));
    base.push(ids.length ? sql`m.id in (${sql.join(ids.map((id) => sql`${id}`), sql`, `)})` : sql`false`);
  }

  const isOpen = missingOpenSql(nowIso);
  const isNr = missingNoResponseSql(nowIso);
  const where: SQL[] = [...base];
  if (tab === 'all') where.push(isOpen);
  else if (tab === 'missing') where.push(isOpen, sql`m.kind = 'missing'`);
  else if (tab === 'vdo') where.push(isOpen, sql`m.kind = 'video'`);
  else if (tab === 'nr') where.push(isNr);
  else where.push(sql`(m.answer_status is not null or ${isNr})`);

  if (tab === 'hist') {
    if (f === 'received') where.push(sql`m.answer_status = 'received'`);
    else if (f === 'not') where.push(sql`m.answer_status = 'not_received'`);
    else if (f === 'nr') where.push(isNr);
  }
  // Method on every tab (?method=); older pages sent it as ?f= on open tabs.
  const method = p.get('method') ?? (tab === 'hist' ? 'all' : f);
  if (method === 'cashout' || method === 'send') {
    where.push(sql`m.method = ${method === 'cashout' ? 'cashout' : 'sendmoney'}`);
  }
  const wallet = parseMissingWalletType(p.get('wallet') ?? '');
  if (wallet) where.push(sql`m.wallet_type = ${wallet}`);
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
    where.push(sql`(m.shop_name ilike ${like} or m.reference ilike ${like} or m.wallet_type ilike ${like})`);
  }

  // Sort key: created_at (oldest first) or close time (newest first).
  const hist = tab === 'hist';
  // No Response closes at its deadline (created + window + paused time).
  const sortKey = hist ? sql`coalesce(m.answered_at, ${missingDeadlineSql('m')})` : sql`m.created_at`;
  const pageWhere = [...where];
  if (cursor) {
    pageWhere.push(
      hist
        ? sql`(${sortKey}, m.id) < (${cursor.sk}::timestamptz, ${cursor.id})`
        : sql`(${sortKey}, m.id) > (${cursor.sk}::timestamptz, ${cursor.id})`
    );
  }
  const limit = isExport ? MISSING_EXPORT_MAX : MISSING_PAGE_SIZE;
  const order = hist ? sql`${sortKey} desc, m.id desc` : sql`${sortKey} asc, m.id asc`;

  const [list, summary, maintenance] = await Promise.all([
    db.execute(sql`
      select m.id, m.shop_name, m.reference, m.amount, m.method, m.kind, m.wallet_type, m.proof_url, m.created_at,
             m.answer_status, m.answer_reason, m.correct_reference, m.remark, m.answered_at, u.username as answered_by,
             m.window_ms, m.paused_ms, m.paused_since,
             ${sortKey}::text as sk
      from missing_cases m left join users u on u.id = m.answered_by
      where ${sql.join(pageWhere, sql` and `)}
      order by ${order}
      limit ${limit + 1}`),
    cursor || isExport
      ? Promise.resolve(null)
      : db.execute(sql`
          select (select count(*)::int from missing_cases m where ${sql.join(where, sql` and `)}) as count,
                 (select coalesce(sum(m.amount), 0)::float8 from missing_cases m where ${sql.join(where, sql` and `)}) as total,
                 (select coalesce(max(m.id), 0)::int from missing_cases m where ${sql.join(base, sql` and `)}) as max_id`),
    maintenanceWalletsNow(),
  ]);

  const rows = list.rows as Row[];
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  const s = summary?.rows[0] as { count: number; total: number; max_id: number } | undefined;

  const body: MissingListResponse = {
    now: new Date().toISOString(),
    cases: page.map(toDto),
    nextCursor: !isExport && rows.length > limit && last ? `${last.sk}|${last.id}` : null,
    summary: s ? { count: Number(s.count), total: Number(s.total), maxId: Number(s.max_id) } : null,
    maintenance,
  };
  return NextResponse.json(body, { headers: { 'Cache-Control': 'no-store' } });
}

// "<postgres timestamptz text>|<id>" — validated so only a real timestamp
// and integer ever reach the query (both are bound parameters anyway).
const PG_TS = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d{1,6})?([+-]\d{2}(:?\d{2})?|Z)?$/;
function parseCursor(v: string | null): { sk: string; id: number } | null {
  if (!v) return null;
  const i = v.lastIndexOf('|');
  if (i <= 0) return null;
  const sk = v.slice(0, i);
  const id = Number(v.slice(i + 1));
  if (!Number.isInteger(id) || id <= 0 || !PG_TS.test(sk)) return null;
  return { sk, id };
}

function toDto(r: Row): MissingCaseDto {
  return {
    id: Number(r.id),
    shopName: r.shop_name,
    reference: r.reference,
    amount: Number(r.amount),
    method: r.method as MissingMethod,
    kind: r.kind as MissingKind,
    walletType: parseMissingWalletType(r.wallet_type),
    proofUrl: r.proof_url,
    createdAt: iso(r.created_at),
    windowMs: r.window_ms === null || r.window_ms === undefined ? MISSING_ANSWER_WINDOW_MS : Number(r.window_ms),
    pausedMs: Number(r.paused_ms ?? 0),
    pausedSince: r.paused_since ? iso(r.paused_since) : null,
    answer:
      r.answer_status && r.answered_at
        ? {
            status: r.answer_status as MissingAnswerStatus,
            reason: r.answer_reason ?? '',
            correctReference: r.correct_reference ?? '',
            remark: r.remark ?? '',
            answeredAt: iso(r.answered_at),
            answeredBy: r.answered_by ?? '',
          }
        : null,
  };
}
