// Missing case counts per leader × Created month (Bangladesh time) × shop —
// the one query behind Leader Performance, shared by the staff page
// (/api/missing-cases/leader-performance) and the agent app's grade card
// (/api/leader/performance) so both always count the same way.
// Status = the Missing page's rule: answered → Received / Not Received, still
// open (incl. paused by wallet maintenance) → Pending, else No Response.
// Cases with no leader are left out.
import { sql, type SQL } from 'drizzle-orm';
import { getDb } from '@/app/lib/db/client';
import { missingOpenSql, syncMissingMaintenance } from '@/app/lib/services/missingTimerService';
import type { MonthKey, ShopCounts } from '@/app/lib/leaderPerformance';

export type ShopMonthCounts = ShopCounts & { leader: string; month: MonthKey };

type Row = {
  leader: string;
  month: string;
  shop: string;
  missing: number;
  video: number;
  received: number;
  not_received: number;
  no_response: number;
  pending_missing: number;
  pending_video: number;
};

const BDT_MONTH = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka', year: 'numeric', month: '2-digit' });
// 'YYYY-MM' of `now` in Bangladesh time.
export const bdtMonth = (now: Date): MonthKey => BDT_MONTH.format(now).slice(0, 7);
// Start of that BDT month as an instant (Bangladesh is a fixed UTC+6, no DST).
export function bdtMonthStart(month: MonthKey): Date {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1) - 6 * 3600 * 1000);
}

export async function missingShopMonthCounts(opts: { leaderId?: number; from?: Date; now?: Date } = {}): Promise<ShopMonthCounts[]> {
  const now = opts.now ?? new Date();
  await syncMissingMaintenance(now);
  const open = missingOpenSql(now.toISOString());
  const where: SQL[] = [];
  if (opts.leaderId != null) where.push(sql`m.leader_id = ${opts.leaderId}`);
  if (opts.from) where.push(sql`m.created_at >= ${opts.from.toISOString()}::timestamptz`);

  const res = await getDb().execute(sql`
    with c as (
      select l.name as leader,
             to_char(m.created_at at time zone 'Asia/Dhaka', 'YYYY-MM') as month,
             m.shop_name as shop,
             m.kind,
             (case when m.answer_status = 'received' then 'received'
                   when m.answer_status = 'not_received' then 'not_received'
                   when ${open} then 'pending'
                   else 'nr' end) as status
      from missing_cases m
      join leaders l on l.id = m.leader_id
      ${where.length ? sql`where ${sql.join(where, sql` and `)}` : sql``}
    )
    select leader, month, shop,
           count(*) filter (where kind = 'missing')::int as missing,
           count(*) filter (where kind = 'video')::int as video,
           count(*) filter (where status = 'received')::int as received,
           count(*) filter (where status = 'not_received')::int as not_received,
           count(*) filter (where status = 'nr')::int as no_response,
           count(*) filter (where status = 'pending' and kind = 'missing')::int as pending_missing,
           count(*) filter (where status = 'pending' and kind = 'video')::int as pending_video
    from c
    group by leader, month, shop`);

  return (res.rows as Row[]).map((r) => ({
    leader: r.leader,
    month: r.month,
    shop: r.shop,
    missing: Number(r.missing),
    video: Number(r.video),
    received: Number(r.received),
    notReceived: Number(r.not_received),
    noResponse: Number(r.no_response),
    pendingMissing: Number(r.pending_missing),
    pendingVideo: Number(r.pending_video),
  }));
}
