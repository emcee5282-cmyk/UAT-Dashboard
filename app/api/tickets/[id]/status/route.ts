import { NextRequest, NextResponse } from 'next/server';
import { eq, sql } from 'drizzle-orm';
import { getDb } from '@/app/lib/db/client';
import { ticketMessages, tickets } from '@/app/lib/db/schema';
import { authorizeApi } from '@/app/lib/auth/guard';
import { canSettleTicket } from '@/app/lib/auth/permissions';
import { isClosedStatus } from '@/app/lib/ticketKinds';
import { leaveWaitingFields } from '@/app/lib/services/ticketAutoStatusService';
import { markTeamRead } from '@/app/lib/ticketReadState';
import { wipeClosedTicketFiles } from '@/app/lib/services/ticketFilesService';

const VALID_STATUSES = ['pending', 'ongoing', 'settled', 'waiting_on_leader'] as const;
const STATUS_LABEL: Record<(typeof VALID_STATUSES)[number], string> = {
  pending: 'Pending',
  ongoing: 'Ongoing',
  settled: 'Settled',
  waiting_on_leader: 'Waiting on leader',
};

// Staff/admin-only (admin now shares the staff queue, see middleware.ts).
// Logs the change as a 'system' ticket_messages row (visible to both sides
// in the same thread) rather than a separate history table — simplest
// option that still answers "who changed it, when."
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authorizeApi(request);
  if (auth instanceof NextResponse) return auth;
  const { session } = auth;

  const ticketId = Number((await params).id);
  if (!Number.isInteger(ticketId)) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  let body: { status?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  }

  const status = (body.status ?? '') as (typeof VALID_STATUSES)[number];
  if (!VALID_STATUSES.includes(status)) {
    return NextResponse.json({ error: 'A valid status is required.' }, { status: 400 });
  }

  const db = getDb();
  const [ticket] = await db.select({ status: tickets.status, title: tickets.title }).from(tickets).where(eq(tickets.id, ticketId)).limit(1);
  // OPS settles Agent concern; ACC settles Shop replacement + Adding new
  // account (see TICKET_SETTLE_PERMISSION in permissions.ts).
  if (!ticket || !canSettleTicket(session.permissions, ticket.title)) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  if (ticket.status === status) {
    return NextResponse.json({ error: 'Ticket is already in that status.' }, { status: 400 });
  }

  // Settled and Rejected are both terminal — once reached, staff can't
  // reopen back to Pending/Ongoing. Enforced here (not just by hiding the
  // buttons client-side) so a stale tab or a direct API call can't bypass
  // it. Rejected itself is only ever reached via POST .../reject (it needs
  // to send the templated message too, not just flip a status), not this
  // route — VALID_STATUSES above doesn't include it.
  if (isClosedStatus(ticket.status)) {
    return NextResponse.json({ error: 'This ticket is closed and cannot be reopened.' }, { status: 400 });
  }

  // Moving to 'ongoing' assigns the ticket to the caller (the claim). Going
  // to 'waiting_on_leader' keeps the current assignee, or assigns the caller
  // if nobody had claimed it yet.
  // Entering Waiting on leader starts its timer; any other change banks and
  // clears it (see ticketAutoStatusService.ts).
  const waitingFields = status === 'waiting_on_leader' ? { waitingSince: new Date(), closeWarningSentAt: null } : leaveWaitingFields();
  const assignment =
    status === 'ongoing'
      ? { assignedTo: session.userId }
      : status === 'waiting_on_leader'
        ? { assignedTo: sql`coalesce(${tickets.assignedTo}, ${session.userId})` }
        : {};
  const [updated] = await db
    .update(tickets)
    // Settled = done: the staff "Urgent" for the leader goes for good (0058).
    .set({ status, updatedAt: new Date(), staffLastViewedAt: new Date(), ...assignment, ...waitingFields, ...(isClosedStatus(status) ? { replyUrgentAt: null, replyUrgentBy: null } : {}) })
    .where(eq(tickets.id, ticketId))
    .returning();

  // Moving to 'ongoing' is treated as staff claiming the ticket — logged
  // as a distinct 'assigned' kind (not a plain status-change line) because
  // its display text is role-sensitive: GET /api/tickets/:id redacts the
  // assignee's name entirely for leader callers. This response always goes
  // to a staff/admin caller (this route is staff/admin-only), so returning
  // the name-bearing text here is safe.
  const [logEntry] = await db
    .insert(ticketMessages)
    .values(
      status === 'ongoing'
        ? {
            ticketId,
            senderId: session.userId,
            senderRole: 'system',
            kind: 'assigned',
            message: `This ticket has been assigned to ${session.username}.`,
          }
        : {
            ticketId,
            senderId: session.userId,
            senderRole: 'system',
            // 'waiting_on_leader' kind: hidden from leaders, who are served
            // this status as Ongoing (see app/lib/ticketKinds.ts).
            kind: status === 'waiting_on_leader' ? 'waiting_on_leader' : null,
            message: `Status changed to ${STATUS_LABEL[status]} by ${session.username}.`,
          }
    )
    .returning();

  // Acting on the ticket counts as the team having opened it.
  await markTeamRead(ticketId, session.userId);
  // Settled = done: wipe the uploaded shops template (holds PINs).
  if (isClosedStatus(status)) await wipeClosedTicketFiles(ticketId);
  return NextResponse.json({ ticket: updated, message: logEntry }, { headers: { 'Cache-Control': 'no-store' } });
}
