// Staff → Missing → Leader Performance: case counts per leader per month
// (Created month in Bangladesh time) plus each leader's top 10 shops per
// month. Read-only; permission page.missing.view (covered by the
// /api/missing-cases rule in permissions.ts). Scores / grades are worked out
// on the page from these counts (app/lib/leaderPerformance.ts).
// Status uses the same rule as the Missing page: answered → Received / Not
// Received, still open (incl. paused by wallet maintenance) → Pending, else
// No Response. Cases with no leader are left out.
import { NextRequest, NextResponse } from 'next/server';
import { sql } from 'drizzle-orm';
import { getDb } from '@/app/lib/db/client';
import { authorizeApi } from '@/app/lib/auth/guard';
import { missingOpenSql, syncMissingMaintenance } from '@/app/lib/services/missingTimerService';
import { EMPTY_COUNTS, rankShops, sumCounts, type CaseCounts, type LeaderPerformanceData, type ShopCounts, type ShopRank } from '@/app/lib/leaderPerformance';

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

export async function GET(request: NextRequest) {
  const auth = await authorizeApi(request);
  if (auth instanceof NextResponse) return auth;

  const now = new Date();
  await syncMissingMaintenance(now);
  const open = missingOpenSql(now.toISOString());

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

  // leader → month → shops
  const byLeader = new Map<string, Map<string, ShopCounts[]>>();
  const monthSet = new Set<string>();
  for (const r of res.rows as Row[]) {
    monthSet.add(r.month);
    let months = byLeader.get(r.leader);
    if (!months) byLeader.set(r.leader, (months = new Map()));
    let shops = months.get(r.month);
    if (!shops) months.set(r.month, (shops = []));
    shops.push({
      shop: r.shop,
      missing: Number(r.missing),
      video: Number(r.video),
      received: Number(r.received),
      notReceived: Number(r.not_received),
      noResponse: Number(r.no_response),
      pendingMissing: Number(r.pending_missing),
      pendingVideo: Number(r.pending_video),
    });
  }

  const currentMonth = BDT_MONTH.format(now).slice(0, 7);
  monthSet.add(currentMonth);
  const months = [...monthSet].sort().reverse();

  const data: LeaderPerformanceData = { currentMonth, months, leaders: [], topShops: {} };
  for (const [leader, leaderMonths] of byLeader) {
    const counts: Record<string, CaseCounts> = {};
    const top: Record<string, Record<ShopRank, ShopCounts[]>> = {};
    for (const [month, shops] of leaderMonths) {
      counts[month] = shops.length ? sumCounts(shops) : { ...EMPTY_COUNTS };
      // Both rankings, so the page's "Top 10" select switches without a reload.
      top[month] = { total: rankShops(shops, 'total'), pending: rankShops(shops, 'pending') };
    }
    data.leaders.push({ leader, months: counts });
    data.topShops[leader] = top;
  }

  return NextResponse.json(data, { headers: { 'Cache-Control': 'no-store' } });
}
