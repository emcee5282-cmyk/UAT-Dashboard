import { NextResponse } from 'next/server';
import { authorizeApi } from '@/app/lib/auth/guard';
import { getBalanceTxnShops, getBalanceTxnLastImports, importBalanceTxnUpload } from '@/app/lib/services/balanceTxnService';

// Send Money Balance page — Total DP / Total WD from the Deposit (DP) and
// Payout (WD) transaction exports (app/lib/services/balanceTxnService.ts).
// GET: the shop list the upload preview checks against + each kind's last
// import. POST body: { kind: 'dp' | 'wd', wallets: EstimateWalletSum[],
// fileName } — summed in the browser (app/lib/estimateTransactions.ts).
export async function GET(request: Request) {
  const auth = await authorizeApi(request);
  if (auth instanceof NextResponse) return auth;
  try {
    const [shops, lastImports] = await Promise.all([getBalanceTxnShops('sendmoney'), getBalanceTxnLastImports('sendmoney')]);
    return NextResponse.json({ shops, lastImports });
  } catch (err) {
    console.error('[PG_READ_FAILED] sendmoney balance-txn', err);
    return NextResponse.json({ error: 'Could not load the shop list.' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const auth = await authorizeApi(request);
  if (auth instanceof NextResponse) return auth;
  try {
    const body = await request.json();
    const fileName: unknown = body?.fileName;
    const result = await importBalanceTxnUpload(
      'sendmoney',
      body?.kind,
      body?.wallets,
      typeof fileName === 'string' ? fileName : 'unknown.xlsx',
      auth.session.name || auth.session.username || 'Operations Admin'
    );
    console.log(`[PG_UPLOAD_OK] sendmoney balance-txn kind=${result.kind} day=${result.businessDate} wallets=${result.walletCount} unattached=${result.unattachedCount}`);
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Import failed';
    console.error('[PG_UPLOAD_FAILED] sendmoney balance-txn', err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
