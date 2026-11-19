import { NextResponse } from 'next/server';
import { getAgentReport } from '@/app/lib/services/agentReportService';
import { authorizeApi } from '@/app/lib/auth/guard';

// REPORT → Agent Report. Read-only — leader list per product plus the
// Balance Limit upload time used for the page's "Last Update".
export async function GET(request: Request) {
  const auth = await authorizeApi(request);
  if (auth instanceof NextResponse) return auth;
  try {
    const product = new URL(request.url).searchParams.get('product');
    if (product !== 'cashout' && product !== 'sendmoney') {
      return NextResponse.json({ error: 'Missing or invalid product (expected "cashout" or "sendmoney")' }, { status: 400 });
    }
    const report = await getAgentReport(product);
    return NextResponse.json(report, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to load agent report';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
