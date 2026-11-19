import { NextResponse } from 'next/server';
import { authorizeApi } from '@/app/lib/auth/guard';
import { RateInputError, getCommissionRatesPage, saveCommissionRate, type SaveRateInput } from '@/app/lib/services/commissionRateService';

// REPORT → Commission Rates.
//   GET  ?product=cashout|sendmoney → roster (leader › group › shop) + every
//        rate row on that line (the page resolves them client-side with the
//        same resolver the server uses).
//   POST → saves a rate (inserts rows only — commission_rates is append-only).
// No permission entry of its own: reads fall to the default data-view rule,
// writes to admin-only (permissions.ts DEFAULT_API_WRITE).
export async function GET(request: Request) {
  const auth = await authorizeApi(request);
  if (auth instanceof NextResponse) return auth;
  try {
    const product = new URL(request.url).searchParams.get('product');
    if (product !== 'cashout' && product !== 'sendmoney') {
      return NextResponse.json({ error: 'Missing or invalid product (expected "cashout" or "sendmoney")' }, { status: 400 });
    }
    return NextResponse.json(await getCommissionRatesPage(product), { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to load commission rates';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const auth = await authorizeApi(request);
  if (auth instanceof NextResponse) return auth;
  let body: SaveRateInput;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  try {
    const result = await saveCommissionRate(body, auth.session.username);
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof RateInputError) return NextResponse.json({ error: err.message }, { status: 400 });
    const message = err instanceof Error ? err.message : 'Failed to save rate';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
