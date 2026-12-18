import { NextResponse } from 'next/server';
import { readTransferQueueRulesPg, readBundleConfigPg, readMetaConfigPg } from '@/app/lib/db/read/transferQueue';
import { authorizeApi } from '@/app/lib/auth/guard';

// Settings → Transfer Queue Settings. The values saved here (Postgres) are
// the ONLY source the live Transfer Queue uses — no Google Sheet, no
// Production/Configuration switch.
export async function GET(request: Request) {
  const auth = await authorizeApi(request);
  if (auth instanceof NextResponse) return auth;
  try {
    const [rules, bundle, meta] = await Promise.all([readTransferQueueRulesPg(), readBundleConfigPg(), readMetaConfigPg()]);
    return NextResponse.json(
      { rules, bundle, meta: { version: meta.version, updatedBy: meta.updatedBy, updatedAt: meta.updatedAt } },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Error fetching Transfer Queue configuration';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
