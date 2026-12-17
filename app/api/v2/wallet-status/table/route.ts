import { NextResponse } from 'next/server';
import { getCashoutOpeningRows, getSendMoneyOpeningPgRows } from '@/app/lib/services/openingPageService';
import { getBalanceLimitRows } from '@/app/lib/db/read/balanceLimit';
import {
  readCashoutWalletStatus,
  readCashoutWalletRemarks,
  readCashoutWalletOverrides,
  readSendMoneyWalletStatus,
  readSendMoneyWalletRemarks,
  readSendMoneyWalletOverrides,
  mergeWalletStatusRemarksAndOverrides,
} from '@/app/lib/walletStatus';
import { readWalletStatusOverridesPg } from '@/app/lib/db/read/walletStatus';
import { authorizeApi } from '@/app/lib/auth/guard';
import { runWsTable, wsQueryFromParams, type WsBaseRow, type WsConfig, type WsTableResponse } from '@/app/lib/walletStatusTable';
import { buildSmWalletStatusRows, SM_WS_CONFIG, SM_WS_SORT_KEYS } from '@/app/lib/sendMoneyWalletStatusRows';
import { buildCoWalletStatusRows, CO_WS_CONFIG, CO_WS_SORT_KEYS } from '@/app/lib/cashoutWalletStatusRows';

// Wallet Status (both products), server-paged: builds the same rows the page
// used to build in the browser (Opening + Balance Limit + Wallet Status
// settings, same sources as /api/v2/opening, /api/v2/balance-limit and
// /api/wallet-status), then searches / filters / sorts them with the pages'
// own rules (app/lib/walletStatusTable.ts) and returns one page + the filter
// counts + the Available Limit panel totals.
//   ?product=cashout|sendmoney (required)
//   ?q= &exL= &exT= &exD= &exW= &exS= &exWS= (JSON string arrays) &sort= &dir= &def=1 &page= &size=
//   ?export=1  every matching row in sort order (Export / Export Selected)
//   ?fresh=1   rebuild (Refresh, after every save)
// Rows are kept for a few seconds so paging / prefetch / filters don't
// rebuild them each request.
type Product = 'cashout' | 'sendmoney';
const TTL_MS = 15_000;
const cached = new Map<Product, { at: number; rows: WsBaseRow[] }>();
const loading = new Map<Product, Promise<WsBaseRow[]>>();

// Same branch as the /api/wallet-status and /api/sendmoney/wallet-status GETs.
async function readSettings(product: Product): Promise<unknown> {
  if (product === 'cashout') {
    if (process.env.NEXT_PUBLIC_WALLET_STATUS_SOURCE_CASHOUT === 'postgres') return readWalletStatusOverridesPg('cashout');
    const [status, remarks, overrides] = await Promise.all([readCashoutWalletStatus(), readCashoutWalletRemarks(), readCashoutWalletOverrides()]);
    return mergeWalletStatusRemarksAndOverrides(status, remarks, overrides);
  }
  if (process.env.NEXT_PUBLIC_WALLET_STATUS_SOURCE_SENDMONEY === 'postgres') return readWalletStatusOverridesPg('sendmoney');
  const [status, remarks, overrides] = await Promise.all([readSendMoneyWalletStatus(), readSendMoneyWalletRemarks(), readSendMoneyWalletOverrides()]);
  return mergeWalletStatusRemarksAndOverrides(status, remarks, overrides);
}

// JSON round trip = exactly what the page used to receive over the wire.
const asJson = <T,>(value: unknown): T => JSON.parse(JSON.stringify(value)) as T;

async function buildRows(product: Product): Promise<WsBaseRow[]> {
  const [opening, balRows, settings] = await Promise.all([
    product === 'cashout' ? getCashoutOpeningRows(false) : getSendMoneyOpeningPgRows(false),
    getBalanceLimitRows(product),
    readSettings(product),
  ]);
  const balJson = asJson<Parameters<typeof buildSmWalletStatusRows>[1]>({ rows: balRows });
  if (product === 'cashout') {
    return buildCoWalletStatusRows(asJson(opening), balJson, asJson(settings));
  }
  return buildSmWalletStatusRows(asJson(opening), balJson, asJson(settings));
}

async function loadRows(product: Product, fresh: boolean): Promise<WsBaseRow[]> {
  const hit = cached.get(product);
  if (!fresh && hit && Date.now() - hit.at < TTL_MS) return hit.rows;
  const inFlight = loading.get(product);
  if (!fresh && inFlight) return inFlight;
  const p = buildRows(product).then((rows) => {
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
    const cfg = (product === 'cashout' ? CO_WS_CONFIG : SM_WS_CONFIG) as unknown as WsConfig<WsBaseRow>;
    const query = wsQueryFromParams(url.searchParams, product === 'cashout' ? CO_WS_SORT_KEYS : SM_WS_SORT_KEYS, 'shopName');
    const { sorted, ...rest } = runWsTable(rows, query, cfg);
    if (url.searchParams.get('export') === '1') {
      return NextResponse.json({ rows: sorted }, { headers: { 'Cache-Control': 'no-store' } });
    }
    const body: WsTableResponse<WsBaseRow> = rest;
    return NextResponse.json(body, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to load Wallet Status';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
