import { NextResponse } from 'next/server';
import { getCashoutTransferQueueRows, getSendMoneyTransferQueueRows } from '@/app/lib/services/transferQueueService';
import { authorizeApi } from '@/app/lib/auth/guard';
import { fromTqPgRow, runTqTable, tqQueryFromParams, type QueueRow, type TqTableResponse } from '@/app/lib/transferQueueTable';

// Transfer Queue (both products), server-paged: the same rows
// /api/v2/transfer-queue returns, searched / filtered / sorted HERE with the
// pages' own rules (app/lib/transferQueueTable.ts) — the browser only
// downloads the rows on screen + the Correct Group counts.
//   ?product=cashout|sendmoney (required)
//   ?q= &vis= (visible column keys) &exG= (JSON string array) &sort= &dir= &page= &size=
//   ?export=1  every matching row in sort order (Export button)
//   ?fresh=1   rebuild the queue (Refresh button)
// Rows are kept for a few seconds so paging / prefetch / filters don't
// rebuild the queue each request.
const TTL_MS = 15_000;
type Product = 'cashout' | 'sendmoney';
const cached = new Map<Product, { at: number; rows: QueueRow[] }>();
const loading = new Map<Product, Promise<QueueRow[]>>();

async function loadRows(product: Product, fresh: boolean): Promise<QueueRow[]> {
  const hit = cached.get(product);
  if (!fresh && hit && Date.now() - hit.at < TTL_MS) return hit.rows;
  const inFlight = loading.get(product);
  if (!fresh && inFlight) return inFlight;
  const p = (product === 'cashout' ? getCashoutTransferQueueRows() : getSendMoneyTransferQueueRows()).then((pg) => {
    const rows = pg.map(fromTqPgRow);
    cached.set(product, { at: Date.now(), rows });
    return rows;
  });
  loading.set(product, p);
  try {
    return await p;
  } finally {
    if (loading.get(product) === p) loading.delete(product);
  }
}

export async function GET(request: Request) {
  const auth = await authorizeApi(request);
  if (auth instanceof NextResponse) return auth;
  try {
    const url = new URL(request.url);
    const product = url.searchParams.get('product');
    if (product !== 'cashout' && product !== 'sendmoney') {
      return NextResponse.json({ error: 'Missing or invalid product (expected "cashout" or "sendmoney")' }, { status: 400 });
    }
    const rows = await loadRows(product, url.searchParams.get('fresh') === '1');
    const { sorted, ...rest } = runTqTable(rows, tqQueryFromParams(url.searchParams));
    if (url.searchParams.get('export') === '1') {
      return NextResponse.json({ rows: sorted }, { headers: { 'Cache-Control': 'no-store' } });
    }
    const body: TqTableResponse = rest;
    return NextResponse.json(body, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to fetch Transfer Queue rows';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
