// Staff → Missing → Leader Performance: case counts per leader per month
// (Created month in Bangladesh time) plus each leader's top 10 shops per
// month, ranked both ways (most cases / most pending, rankShops). Read-only;
// permission page.missing.view (covered by the /api/missing-cases rule in
// permissions.ts). Scores / grades are worked out on the page from these
// counts (app/lib/leaderPerformance.ts). The counting query is shared with the
// agent app's grade card: app/lib/services/leaderPerformanceService.ts.
import { NextRequest, NextResponse } from 'next/server';
import { authorizeApi } from '@/app/lib/auth/guard';
import { bdtMonth, missingShopMonthCounts } from '@/app/lib/services/leaderPerformanceService';
import { EMPTY_COUNTS, rankShops, sumCounts, type CaseCounts, type LeaderPerformanceData, type ShopCounts, type ShopRank } from '@/app/lib/leaderPerformance';

export async function GET(request: NextRequest) {
  const auth = await authorizeApi(request);
  if (auth instanceof NextResponse) return auth;

  const now = new Date();
  const rows = await missingShopMonthCounts({ now });

  // leader → month → shops
  const byLeader = new Map<string, Map<string, ShopCounts[]>>();
  const monthSet = new Set<string>();
  for (const { leader, month, ...shop } of rows) {
    monthSet.add(month);
    let months = byLeader.get(leader);
    if (!months) byLeader.set(leader, (months = new Map()));
    let shops = months.get(month);
    if (!shops) months.set(month, (shops = []));
    shops.push(shop);
  }

  const currentMonth = bdtMonth(now);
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
