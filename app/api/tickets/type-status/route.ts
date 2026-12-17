import { NextRequest, NextResponse } from 'next/server';
import { authorizeApi } from '@/app/lib/auth/guard';
import { getAgentTypeStatuses } from '@/app/lib/services/ticketHoursService';

// Agent app New ticket: each ticket type's open/closed status NOW, computed
// here in Manila time — the phone's clock is never used. Polled while the
// form is open; the submit itself is checked again in POST /api/tickets.
//   → { serverTime, types: [{ code, status }] }
//     status: { state: 'open', closes } | { state: 'closed', next } | { state: 'maintenance' }
export async function GET(request: NextRequest) {
  const auth = await authorizeApi(request);
  if (auth instanceof NextResponse) return auth;
  return NextResponse.json({ serverTime: new Date().toISOString(), types: await getAgentTypeStatuses() }, { headers: { 'Cache-Control': 'no-store' } });
}
