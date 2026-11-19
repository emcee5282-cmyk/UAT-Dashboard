import { NextResponse } from 'next/server';
import { getLeaderLedger } from '@/app/lib/services/agentReportService';
import { authorizeApi } from '@/app/lib/auth/guard';

// REPORT → Agent Report's GROUP / SHOP levels. Read-only — one leader's
// shops grouped by family name, with group and shop figures.
export async function GET(request: Request) {
  const auth = await authorizeApi(request);
  if (auth instanceof NextResponse) return auth;
  try {
    const params = new URL(request.url).searchParams;
    const product = params.get('product');
    const leader = params.get('leader') ?? '';
    if (product !== 'cashout' && product !== 'sendmoney') {
      return NextResponse.json({ error: 'Missing or invalid product (expected "cashout" or "sendmoney")' }, { status: 400 });
    }
    if (!leader.trim()) return NextResponse.json({ error: 'Missing leader' }, { status: 400 });
    const ledger = await getLeaderLedger(product, leader);
    return NextResponse.json(ledger, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to load leader ledger';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
