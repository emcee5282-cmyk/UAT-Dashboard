// Leader portal → Missing: live counts, polled every few seconds while the
// page is open (background requests — never count as activity). The list
// itself only reloads on open / pull-to-refresh; this tells the leader new
// cases arrived. ?since=<highest case id the page has loaded>.
// One indexed query (missing_cases_leader_id_idx). A sub agent's counts only
// include its families' shops (getAgentScope), counted here in JS.
import { NextRequest, NextResponse } from 'next/server';
import { sql } from 'drizzle-orm';
import { getDb } from '@/app/lib/db/client';
import { authorizeApi } from '@/app/lib/auth/guard';
import { filterByScope, getAgentScope } from '@/app/lib/auth/agentScope';
import { requireMissingUnlocked } from '@/app/lib/services/missingPinService';
import { MISSING_ANSWER_WINDOW_MS } from '@/app/lib/missingCases';

export async function GET(request: NextRequest) {
  const auth = await authorizeApi(request, ['tickets.raise']);
  if (auth instanceof NextResponse) return auth;
  const { session } = auth;
  const scope = getAgentScope(session);
  if (!scope) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const locked = await requireMissingUnlocked(session);
  if (locked) return locked;

  const since = Math.max(0, Math.floor(Number(request.nextUrl.searchParams.get('since')) || 0));
  const openFrom = new Date(Date.now() - MISSING_ANSWER_WINDOW_MS);
  if (scope.families !== null) {
    const res = await getDb().execute(sql`
      SELECT id, shop_name AS "shopName", (answer_status IS NULL AND created_at > ${openFrom.toISOString()}::timestamptz) AS "open"
      FROM missing_cases
      WHERE leader_id = ${scope.leaderId} AND (id > ${since} OR (answer_status IS NULL AND created_at > ${openFrom.toISOString()}::timestamptz))
    `);
    const mine = filterByScope(scope, res.rows as { id: number; shopName: string; open: boolean }[], (r) => r.shopName);
    return NextResponse.json(
      { newCount: mine.filter((r) => Number(r.id) > since).length, pending: mine.filter((r) => r.open).length },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  }
  const res = await getDb().execute(sql`
    SELECT
      count(*) FILTER (WHERE id > ${since})::int AS "newCount",
      count(*) FILTER (WHERE answer_status IS NULL AND created_at > ${openFrom.toISOString()}::timestamptz)::int AS "pending"
    FROM missing_cases
    WHERE leader_id = ${scope.leaderId} AND (id > ${since} OR (answer_status IS NULL AND created_at > ${openFrom.toISOString()}::timestamptz))
  `);
  const row = (res.rows[0] ?? {}) as { newCount?: number; pending?: number };
  return NextResponse.json({ newCount: Number(row.newCount ?? 0), pending: Number(row.pending ?? 0) }, { headers: { 'Cache-Control': 'no-store' } });
}
