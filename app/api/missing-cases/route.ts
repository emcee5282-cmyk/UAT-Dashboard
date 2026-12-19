// Staff → Missing: every case the sender system posted
// (/api/integrations/missing-cases), all leaders, newest first — read-only.
// Paged by id cursor so the page only ever loads 30 at a time:
//   ?limit=30&before_id=<smallest id shown>  → the next (older) 30
//   ?export=1 → every match (≤10,000) for the Export button
// Filters: ?q= (shop / reference / leader / wallet), ?status= pending | nr |
// received | not_received, ?method= cashout | sendmoney, ?kind= missing | video,
// ?wallet= nagad | bkash | rocket | upay.
// The first page (no before_id) also returns the status counts for the chips
// (same q / method / kind / wallet filters, every status). Permission: page.missing.view
// (API rule in permissions.ts). Only the slip LINK is sent — never the file.
import { NextRequest, NextResponse } from 'next/server';
import { sql, type SQL } from 'drizzle-orm';
import { getDb } from '@/app/lib/db/client';
import { authorizeApi } from '@/app/lib/auth/guard';
import { MISSING_ANSWER_WINDOW_MS, parseMissingWalletType, type MissingWalletType } from '@/app/lib/missingCases';
import { missingOpenSql, syncMissingMaintenance } from '@/app/lib/services/missingTimerService';

const MAX_LIMIT = 100;
const EXPORT_MAX = 10000;
const STATUSES = ['pending', 'nr', 'received', 'not_received'] as const;
type Status = (typeof STATUSES)[number];

export type StaffMissingCase = {
  id: number;
  createdAt: string;
  expiresAt: string;
  leader: string;
  shopName: string;
  reference: string;
  amount: number;
  method: 'cashout' | 'sendmoney';
  kind: 'missing' | 'video';
  walletType: MissingWalletType | null;
  proofUrl: string;
  status: Status;
  reason: string;
  correctReference: string;
  remark: string;
  answeredAt: string | null;
  answeredBy: string;
};

type Row = {
  id: number;
  created_at: string | Date;
  window_ms: number | null;
  paused_ms: string | number | null;
  paused_since: string | Date | null;
  leader: string | null;
  shop_name: string;
  reference: string;
  amount: string;
  method: string;
  kind: string;
  wallet_type: string | null;
  proof_url: string;
  status: Status;
  answer_reason: string | null;
  correct_reference: string | null;
  remark: string | null;
  answered_at: string | Date | null;
  answered_by: string | null;
};

const iso = (v: string | Date) => new Date(v).toISOString();

export async function GET(request: NextRequest) {
  const auth = await authorizeApi(request);
  if (auth instanceof NextResponse) return auth;

  const p = request.nextUrl.searchParams;
  // ?export=1 → every case matching the filters (Export button), no paging / counts.
  const isExport = p.get('export') === '1';
  const limit = isExport ? EXPORT_MAX : Math.min(MAX_LIMIT, Math.max(1, Math.floor(Number(p.get('limit')) || 30)));
  const beforeId = isExport ? 0 : Math.floor(Number(p.get('before_id')) || 0);
  const q = (p.get('q') ?? '').trim().slice(0, 100);
  const statusRaw = p.get('status') ?? '';
  const status = (STATUSES as readonly string[]).includes(statusRaw) ? (statusRaw as Status) : null;
  const method = p.get('method') === 'cashout' || p.get('method') === 'sendmoney' ? p.get('method') : null;
  const kind = p.get('kind') === 'missing' || p.get('kind') === 'video' ? p.get('kind') : null;
  const wallet = parseMissingWalletType(p.get('wallet'));

  // A case still unanswered after its countdown is No Response; one paused by
  // wallet maintenance stays Pending (app/lib/services/missingTimerService.ts).
  const now = new Date();
  await syncMissingMaintenance(now);
  const statusExpr = sql`(case
    when m.answer_status = 'received' then 'received'
    when m.answer_status = 'not_received' then 'not_received'
    when ${missingOpenSql(now.toISOString())} then 'pending'
    else 'nr' end)`;

  const base: SQL[] = [];
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
    base.push(sql`(m.shop_name ilike ${like} or m.reference ilike ${like} or l.name ilike ${like} or m.wallet_type ilike ${like})`);
  }
  if (method) base.push(sql`m.method = ${method}`);
  if (kind) base.push(sql`m.kind = ${kind}`);
  if (wallet) base.push(sql`m.wallet_type = ${wallet}`);
  const where = (extra: SQL[]) => {
    const all = [...base, ...extra];
    return all.length ? sql`where ${sql.join(all, sql` and `)}` : sql``;
  };

  const listFilters: SQL[] = [];
  if (status) listFilters.push(sql`${statusExpr} = ${status}`);
  if (beforeId > 0) listFilters.push(sql`m.id < ${beforeId}`);

  const db = getDb();
  const from = sql`from missing_cases m left join leaders l on l.id = m.leader_id left join users u on u.id = m.answered_by`;
  const [list, counts] = await Promise.all([
    db.execute(sql`
      select m.id, m.created_at, l.name as leader, m.shop_name, m.reference, m.amount, m.method, m.kind, m.wallet_type, m.proof_url,
             ${statusExpr} as status, m.answer_reason, m.correct_reference, m.remark, m.answered_at, u.username as answered_by,
             m.window_ms, m.paused_ms, m.paused_since
      ${from} ${where(listFilters)}
      order by m.id desc
      limit ${limit + 1}`),
    beforeId > 0 || isExport
      ? Promise.resolve(null)
      : db.execute(sql`select ${statusExpr} as status, count(*)::int as n ${from} ${where([])} group by 1`),
  ]);

  const rows = list.rows as Row[];
  const page = rows.slice(0, limit);
  const cases: StaffMissingCase[] = page.map((r) => ({
    id: Number(r.id),
    createdAt: iso(r.created_at),
    // Deadline incl. paused time; while paused, as if it resumed now.
    expiresAt: new Date(
      new Date(r.created_at).getTime() +
        (r.window_ms ?? MISSING_ANSWER_WINDOW_MS) +
        Number(r.paused_ms ?? 0) +
        (r.paused_since ? Math.max(0, now.getTime() - new Date(r.paused_since).getTime()) : 0)
    ).toISOString(),
    leader: r.leader ?? '',
    shopName: r.shop_name,
    reference: r.reference,
    amount: Number(r.amount),
    method: r.method === 'cashout' ? 'cashout' : 'sendmoney',
    kind: r.kind === 'video' ? 'video' : 'missing',
    walletType: parseMissingWalletType(r.wallet_type),
    proofUrl: r.proof_url,
    status: r.status,
    reason: r.answer_reason ?? '',
    correctReference: r.correct_reference ?? '',
    remark: r.remark ?? '',
    answeredAt: r.answered_at ? iso(r.answered_at) : null,
    answeredBy: r.answered_by ?? '',
  }));

  let statusCounts: Record<Status | 'all', number> | null = null;
  if (counts) {
    statusCounts = { all: 0, pending: 0, nr: 0, received: 0, not_received: 0 };
    for (const c of counts.rows as { status: Status; n: number }[]) {
      statusCounts[c.status] = Number(c.n);
      statusCounts.all += Number(c.n);
    }
  }

  return NextResponse.json({ cases, hasMore: rows.length > limit, counts: statusCounts }, { headers: { 'Cache-Control': 'no-store' } });
}
