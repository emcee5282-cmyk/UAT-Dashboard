import { NextResponse } from 'next/server';
import { getSendMoneyOpeningPgRows } from '@/app/lib/services/openingPageService';
import { getLatestOpeningImportCutoff } from '@/app/lib/services/balanceService';
import { authorizeApi } from '@/app/lib/auth/guard';
import { fromSmOpeningPgRow, runSmOpeningTable, smOpeningQueryFromParams, type SmOpeningRow, type SmOpeningTableResponse } from '@/app/lib/sendMoneyOpeningTable';

// Send Money → Opening, server-paged: the same rows /api/v2/sendmoney/opening
// returns, searched / filtered / sorted / totalled HERE with the page's own
// rules (app/lib/sendMoneyOpeningTable.ts) — the browser only downloads the
// rows on screen + the KPI strip + filter counts.
//   ?q= &exB= &exL= &exT= (JSON string arrays) &sort= &dir= &page= &size=
//   ?export=1  every matching row in sort order (Export button)
//   ?roster=1  every shop code (Bulk Import check), when the wizard opens
//   ?fresh=1   reload from the database (Refresh, after any edit / upload)
// Rows are kept for a few seconds so paging / prefetch / filters don't
// re-read every shop each request; the page asks for fresh=1 after any change.
const TTL_MS = 15_000;
let cached: { at: number; rows: SmOpeningRow[] } | null = null;
let loading: Promise<SmOpeningRow[]> | null = null;

async function loadRows(fresh: boolean): Promise<SmOpeningRow[]> {
  if (!fresh && cached && Date.now() - cached.at < TTL_MS) return cached.rows;
  if (!fresh && loading) return loading;
  const p = getSendMoneyOpeningPgRows(false).then((pg) => {
    const rows = pg.map(fromSmOpeningPgRow);
    cached = { at: Date.now(), rows };
    return rows;
  });
  loading = p;
  try {
    return await p;
  } finally {
    if (loading === p) loading = null;
  }
}

export async function GET(request: Request) {
  const auth = await authorizeApi(request);
  if (auth instanceof NextResponse) return auth;
  try {
    const url = new URL(request.url);
    const rows = await loadRows(url.searchParams.get('fresh') === '1');
    if (url.searchParams.get('roster') === '1') {
      return NextResponse.json({ roster: rows.map((r) => r.agentName) }, { headers: { 'Cache-Control': 'no-store' } });
    }
    const { sorted, ...rest } = runSmOpeningTable(rows, smOpeningQueryFromParams(url.searchParams));
    if (url.searchParams.get('export') === '1') {
      return NextResponse.json({ rows: sorted }, { headers: { 'Cache-Control': 'no-store' } });
    }
    const lastOpeningUpload = await getLatestOpeningImportCutoff('sendmoney').catch(() => null);
    const body: SmOpeningTableResponse = { ...rest, lastOpeningUpload: lastOpeningUpload ? new Date(lastOpeningUpload).toISOString() : null };
    return NextResponse.json(body, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to load Opening data';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
