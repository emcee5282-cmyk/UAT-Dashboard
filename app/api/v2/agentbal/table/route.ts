import { NextResponse } from 'next/server';
import { getAgentBalancesForBalancePage } from '@/app/lib/services/balanceService';
import { getBalanceLimitLastImport } from '@/app/lib/db/read/balanceLimit';
import { authorizeApi } from '@/app/lib/auth/guard';
import { fromCoPgRow, pickWidthSamples, runCoBalanceTable, coQueryFromParams, type CoBalanceRow, type CoBalanceTableResponse } from '@/app/lib/cashoutBalanceTable';

// Cashout → Balance (/agentbal), server-paged: the same rows /api/v2/agentbal
// computes (balanceService getAgentBalancesForBalancePage, cached + invalidated on every upload), searched /
// filtered / sorted / totalled HERE with the page's own rules
// (app/lib/cashoutBalanceTable.ts), so the browser only downloads the 50
// rows on screen + the KPI totals + filter counts — not every shop.
//   ?q= &exL= &exB= &exT= &ws= (JSON string arrays) &sort= &dir= &page= &size=
//   ?export=1  every matching row in sort order (Export button only)
//   ?fresh=1   recompute instead of the cached balances (Refresh button)
//   ?roster=1  just every shop code (Balance Limit upload check), on modal open
// Mapped rows + width samples per cached balances array (same array object
// until the balance cache expires or an upload invalidates it).
const prepared = new WeakMap<object, { all: CoBalanceRow[]; samples: CoBalanceRow[] }>();

export async function GET(request: Request) {
  const auth = await authorizeApi(request);
  if (auth instanceof NextResponse) return auth;
  try {
    const url = new URL(request.url);
    const query = coQueryFromParams(url.searchParams);
    const [pgRows, lastImport] = await Promise.all([
      getAgentBalancesForBalancePage('cashout', { force: url.searchParams.get('fresh') === '1' }),
      getBalanceLimitLastImport('cashout'),
    ]);
    let prep = prepared.get(pgRows);
    if (!prep) {
      const all = pgRows.map(fromCoPgRow);
      prep = { all, samples: pickWidthSamples(all) };
      prepared.set(pgRows, prep);
    }
    const { all, samples } = prep;
    if (url.searchParams.get('roster') === '1') {
      return NextResponse.json({ roster: all.map((r) => r.agentCode) }, { headers: { 'Cache-Control': 'no-store' } });
    }
    const result = runCoBalanceTable(all, query);
    const { sorted, ...rest } = result;
    if (url.searchParams.get('export') === '1') {
      return NextResponse.json({ rows: sorted }, { headers: { 'Cache-Control': 'no-store' } });
    }
    const body: CoBalanceTableResponse = {
      ...rest,
      widthSamples: samples,
      lastBalanceLimitUpload: lastImport?.completedAt ? new Date(lastImport.completedAt).toISOString() : null,
    };
    return NextResponse.json(body, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to compute agent balances';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
