import { NextResponse } from 'next/server';
import { runMissingWebhookSweep } from '@/app/lib/services/missingWebhookService';

// Every-minute VPS cron: sends the Missing response webhook for answered
// cases the answer route could not deliver, and for No Response cases
// (app/lib/services/missingWebhookService.ts). /api/cron/* is exempt from
// the session gate (proxy.ts) — this route checks its own CRON_SECRET and
// fails closed without it.
function checkAuth(request: Request): NextResponse | null {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return NextResponse.json({ error: 'CRON_SECRET not configured on the server' }, { status: 500 });
  }
  if (request.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  }
  return null;
}

export async function POST(request: Request) {
  const authError = checkAuth(request);
  if (authError) return authError;
  try {
    const result = await runMissingWebhookSweep();
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Missing webhook sweep failed';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
