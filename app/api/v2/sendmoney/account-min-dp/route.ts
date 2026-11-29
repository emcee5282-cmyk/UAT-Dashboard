import { NextResponse } from 'next/server';
import { authorizeApi } from '@/app/lib/auth/guard';
import { getAccountMinDpLastImport, importAccountMinDp } from '@/app/lib/services/accountMinDpService';

// Send Money Balance page — Upload > "Manage Accounts": each account's Min
// DP from the Account-Ebanking export (app/lib/services/accountMinDpService.ts).
// GET: last import. POST body: { accounts: { name, minDp }[], fileName } —
// parsed in the browser (app/lib/accountMinDpParser.ts).
export async function GET(request: Request) {
  const auth = await authorizeApi(request);
  if (auth instanceof NextResponse) return auth;
  try {
    return NextResponse.json({ lastImport: await getAccountMinDpLastImport('sendmoney') });
  } catch (err) {
    console.error('[PG_READ_FAILED] sendmoney account-min-dp', err);
    return NextResponse.json({ error: 'Could not load the last import.' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const auth = await authorizeApi(request);
  if (auth instanceof NextResponse) return auth;
  try {
    const body = await request.json();
    const fileName: unknown = body?.fileName;
    const result = await importAccountMinDp(
      'sendmoney',
      body?.accounts,
      typeof fileName === 'string' ? fileName : 'unknown.xlsx',
      auth.session.name || auth.session.username || 'Operations Admin'
    );
    console.log(`[PG_UPLOAD_OK] sendmoney account-min-dp saved=${result.savedCount} matched=${result.matchedCount}`);
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Import failed';
    console.error('[PG_UPLOAD_FAILED] sendmoney account-min-dp', err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
