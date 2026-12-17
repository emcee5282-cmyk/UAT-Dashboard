import { NextResponse } from 'next/server';
import { getAgentBalances } from '@/app/lib/services/balanceService';
import { getBalanceLimitLastImport } from '@/app/lib/db/read/balanceLimit';
import { authorizeApi } from '@/app/lib/auth/guard';
import { fromPgRow, pickWidthSamples, runSmBalanceTable, smQueryFromParams, type SmBalanceRow, type SmBalanceTableResponse } from '@/app/lib/sendMoneyBalanceTable';

// Send Money → Balance, server-paged: the same rows /api/v2/sendmoney/balances
// computes (balanceService, cached + invalidated on every upload), searched /
// filtered / sorted / totalled HERE with the page's own rules
// (app/lib/sendMoneyBalanceTable.ts), so the browser only downloads the 50
// rows on screen + the KPI totals + filter counts — not all ~10,000 shops.
//   ?q= &exL= &exB= &exT= &ws= (JSON string arrays) &sort= &dir= &page= &size=
//   ?export=1  every matching row in sort order (Export button only)
//   ?fresh=1   recompute instead of the cached balances (Refresh button)
//   ?roster=1  just every shop code (Balance Limit upload check), on modal open
// Mapped rows + width samples per cached balances array (same array object
// until the balance cache expires or an upload invalidates it).
const prepared = new WeakMap<object, { all: SmBalanceRow[]; samples: SmBalanceRow[] }>();

export async function GET(request: Request) {
  const auth = await authorizeApi(request);
  if (auth instanceof NextResponse) return auth;
  try {
    const url = new URL(request.url);
    const query = smQueryFromParams(url.searchParams);
    const [pgRows, lastImport] = await Promise.all([
      getAgentBalances('sendmoney', { force: url.searchParams.get('fresh') === '1' }),
      getBalanceLimitLastImport('sendmoney'),
    ]);
    let prep = prepared.get(pgRows);
    if (!prep) {
      const all = pgRows.map(fromPgRow);
      prep = { all, samples: pickWidthSamples(all) };
      prepared.set(pgRows, prep);
    }
    const { all, samples } = prep;
    if (url.searchParams.get('roster') === '1') {
      return NextResponse.json({ roster: all.map((r) => r.agentName) }, { headers: { 'Cache-Control': 'no-store' } });
    }
    const result = runSmBalanceTable(all, query);
    const { sorted, ...rest } = result;
    if (url.searchParams.get('export') === '1') {
      return NextResponse.json({ rows: sorted }, { headers: { 'Cache-Control': 'no-store' } });
    }
    const body: SmBalanceTableResponse = {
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
