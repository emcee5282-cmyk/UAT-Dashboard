import { NextRequest, NextResponse } from 'next/server';
import { and, eq, notInArray } from 'drizzle-orm';
import { getDb } from '@/app/lib/db/client';
import { tickets } from '@/app/lib/db/schema';
import { authorizeApi } from '@/app/lib/auth/guard';
import { ticketForCaller } from '@/app/lib/ticketAccess';
import { CLOSED_TICKET_STATUSES, isClosedStatus } from '@/app/lib/ticketKinds';

// Staff "Urgent" toggle (migration 0058): marks that the team needs the
// LEADER to reply quickly — the agent app shows it on the ticket. Separate
// from tickets.priority (the leader's own urgency for staff). Settlers of
// this ticket's type only; blocked once the ticket is final, and the
// settle / reject / auto-close paths clear it for good.
//   PATCH { urgent: boolean } → { replyUrgentAt }
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authorizeApi(request);
  if (auth instanceof NextResponse) return auth;
  const { session } = auth;
  const access = await ticketForCaller(session, Number((await params).id));
  if (!access || !access.canSettle) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (isClosedStatus(access.ticket.status)) {
    return NextResponse.json({ error: 'This ticket is closed — Urgent no longer applies.' }, { status: 400 });
  }

  let body: { urgent?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  }
  if (typeof body.urgent !== 'boolean') return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });

  // Conditional on still being open — a ticket closed meanwhile isn't re-flagged.
  const [updated] = await getDb()
    .update(tickets)
    // updatedAt: the agent app's list poll (?since=) picks up changed rows by it.
    .set(body.urgent ? { replyUrgentAt: new Date(), replyUrgentBy: session.userId, updatedAt: new Date() } : { replyUrgentAt: null, replyUrgentBy: null, updatedAt: new Date() })
    .where(and(eq(tickets.id, access.ticket.id), notInArray(tickets.status, [...CLOSED_TICKET_STATUSES])))
    .returning({ replyUrgentAt: tickets.replyUrgentAt });
  if (!updated) return NextResponse.json({ error: 'This ticket was closed meanwhile — refresh.' }, { status: 409 });

  return NextResponse.json({ replyUrgentAt: updated.replyUrgentAt }, { headers: { 'Cache-Control': 'no-store' } });
}
