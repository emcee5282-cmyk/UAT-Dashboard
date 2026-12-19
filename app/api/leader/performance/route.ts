// Agent app → Account card: this month's Missing response grade for the
// signed-in leader (Leader Performance rules, app/lib/leaderPerformance.ts —
// the same score / grade staff see on /missing/leader-performance).
// Scoped ONLY by getAgentScope: a leader account gets its whole group; a sub
// agent only the shops of its own families. Only the score, grade and case
// total are returned — no case details, so no Missing PIN needed.
// Month = Created month in Bangladesh time; resets every month (no cases yet
// = 100, Excellent).
import { NextRequest, NextResponse } from 'next/server';
import { authorizeApi } from '@/app/lib/auth/guard';
import { filterByScope, getAgentScope } from '@/app/lib/auth/agentScope';
import { bdtMonth, bdtMonthStart, missingShopMonthCounts } from '@/app/lib/services/leaderPerformanceService';
import { gradeOf, scoreOf, sumCounts, totalOf, type LeaderGrade } from '@/app/lib/leaderPerformance';

export async function GET(request: NextRequest) {
  const auth = await authorizeApi(request, ['tickets.raise']);
  if (auth instanceof NextResponse) return auth;
  const scope = getAgentScope(auth.session);
  if (!scope) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const now = new Date();
  const month = bdtMonth(now);
  const rows = await missingShopMonthCounts({ leaderId: scope.leaderId, from: bdtMonthStart(month), now });
  const counts = sumCounts(filterByScope(scope, rows.filter((r) => r.month === month), (r) => r.shop));
  const score = scoreOf(counts);
  const body: LeaderGrade = { month, score, grade: gradeOf(score), total: totalOf(counts) };
  return NextResponse.json(body, { headers: { 'Cache-Control': 'no-store' } });
}
