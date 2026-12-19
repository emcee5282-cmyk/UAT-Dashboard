// Agent app → this leader's Missing response grade (Leader Performance rules,
// app/lib/leaderPerformance.ts — the same score / grade staff see on
// /missing/leader-performance).
//   GET                → this month: { month, score, grade, total } (account card)
//   GET ?history=1     → + history: the last 12 months (this month always,
//                        earlier months only with cases) + overall average
//                        (Performance page, /leader/performance)
// Scoped ONLY by getAgentScope: a leader account gets its whole group; a sub
// agent only the shops of its own families. Only scores and counts are
// returned — no case details, so no Missing PIN needed.
// Month = Created month in Bangladesh time; resets every month (no cases yet
// = 100, Excellent).
import { NextRequest, NextResponse } from 'next/server';
import { authorizeApi } from '@/app/lib/auth/guard';
import { filterByScope, getAgentScope } from '@/app/lib/auth/agentScope';
import { bdtMonth, bdtMonthStart, missingShopMonthCounts } from '@/app/lib/services/leaderPerformanceService';
import { gradeOf, lastMonths, leaderHistory, scoreOf, sumCounts, totalOf, type CaseCounts, type LeaderGrade, type LeaderHistory } from '@/app/lib/leaderPerformance';

const HISTORY_MONTHS = 12;

export async function GET(request: NextRequest) {
  const auth = await authorizeApi(request, ['tickets.raise']);
  if (auth instanceof NextResponse) return auth;
  const scope = getAgentScope(auth.session);
  if (!scope) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const withHistory = request.nextUrl.searchParams.get('history') === '1';
  const now = new Date();
  const month = bdtMonth(now);
  const months = withHistory ? lastMonths(month, HISTORY_MONTHS) : [month];
  const rows = filterByScope(
    scope,
    await missingShopMonthCounts({ leaderId: scope.leaderId, from: bdtMonthStart(months[months.length - 1]), now }),
    (r) => r.shop
  );

  const byMonth: Record<string, CaseCounts> = {};
  for (const m of months) byMonth[m] = sumCounts(rows.filter((r) => r.month === m));
  const counts = byMonth[month];
  const score = scoreOf(counts);
  const body: LeaderGrade & { history?: LeaderHistory } = { month, score, grade: gradeOf(score), total: totalOf(counts) };
  if (withHistory) body.history = leaderHistory(byMonth, months, month);
  return NextResponse.json(body, { headers: { 'Cache-Control': 'no-store' } });
}
