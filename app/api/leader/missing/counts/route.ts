// Leader portal → Missing: live counts, polled every few seconds while the
// page is open (background requests — never count as activity). The list
// itself only reloads on open / pull-to-refresh; this tells the leader new
// cases arrived. ?since=<highest case id the page has loaded>.
// One indexed query (missing_cases_leader_id_idx). A sub agent's counts only
// include its families' shops (getAgentScope), counted here in JS.
// Also returns the wallets under maintenance now, so the page can show the
// banner and reload its cards when a pause starts or ends.
import { NextRequest, NextResponse } from 'next/server';
import { sql } from 'drizzle-orm';
import { getDb } from '@/app/lib/db/client';
import { authorizeApi } from '@/app/lib/auth/guard';
import { filterByScope, getAgentScope } from '@/app/lib/auth/agentScope';
import { requireMissingUnlocked } from '@/app/lib/services/missingPinService';
import { MISSING_HISTORY_DAYS } from '@/app/lib/missingCases';
import { maintenanceWalletsNow, missingOpenSql, syncMissingMaintenance } from '@/app/lib/services/missingTimerService';

export async function GET(request: NextRequest) {
  const auth = await authorizeApi(request, ['tickets.raise']);
  if (auth instanceof NextResponse) return auth;
  const { session } = auth;
  const scope = getAgentScope(session);
  if (!scope) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const locked = await requireMissingUnlocked(session);
  if (locked) return locked;

  const since = Math.max(0, Math.floor(Number(request.nextUrl.searchParams.get('since')) || 0));
  const now = new Date();
  await syncMissingMaintenance(now);
  const nowIso = now.toISOString();
  const recent = new Date(now.getTime() - MISSING_HISTORY_DAYS * 86400000).toISOString();
  const isOpen = missingOpenSql(nowIso);
  const maintenance = await maintenanceWalletsNow();
  if (scope.families !== null) {
    const res = await getDb().execute(sql`
      SELECT m.id, m.shop_name AS "shopName", ${isOpen} AS "open"
      FROM missing_cases m
      WHERE m.leader_id = ${scope.leaderId} AND m.created_at > ${recent}::timestamptz AND (m.id > ${since} OR ${isOpen})
    `);
    const mine = filterByScope(scope, res.rows as { id: number; shopName: string; open: boolean }[], (r) => r.shopName);
    return NextResponse.json(
      { newCount: mine.filter((r) => Number(r.id) > since).length, pending: mine.filter((r) => r.open).length, maintenance },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  }
  const res = await getDb().execute(sql`
    SELECT
      count(*) FILTER (WHERE m.id > ${since})::int AS "newCount",
      count(*) FILTER (WHERE ${isOpen})::int AS "pending"
    FROM missing_cases m
    WHERE m.leader_id = ${scope.leaderId} AND m.created_at > ${recent}::timestamptz AND (m.id > ${since} OR ${isOpen})
  `);
  const row = (res.rows[0] ?? {}) as { newCount?: number; pending?: number };
  return NextResponse.json({ newCount: Number(row.newCount ?? 0), pending: Number(row.pending ?? 0), maintenance }, { headers: { 'Cache-Control': 'no-store' } });
}
