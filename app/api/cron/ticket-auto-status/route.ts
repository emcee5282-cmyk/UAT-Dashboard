import { NextResponse } from 'next/server';
import { runTicketAutoStatus } from '@/app/lib/services/ticketAutoStatusService';

// Every-minute VPS cron: auto Waiting on leader → 10-min warning → Closed –
// No response (app/lib/services/ticketAutoStatusService.ts). Fires even when
// nobody has the app open; the ticket GETs also run the same idempotent
// sweep, so the two can overlap safely. /api/cron/* is exempt from the
// session gate (proxy.ts) — this route checks its own CRON_SECRET and fails
// closed without it.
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
    const result = await runTicketAutoStatus();
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Ticket auto-status sweep failed';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
