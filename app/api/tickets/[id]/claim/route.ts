import { NextRequest, NextResponse } from 'next/server';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { getDb } from '@/app/lib/db/client';
import { ticketMessages, tickets, users } from '@/app/lib/db/schema';
import { authorizeApi } from '@/app/lib/auth/guard';
import { canSettleTicket } from '@/app/lib/auth/permissions';
import { isClosedStatus } from '@/app/lib/ticketKinds';
import { leaveWaitingFields } from '@/app/lib/services/ticketAutoStatusService';

// "+ Claim" on the staff queue: assigns an unassigned, still-open ticket to
// the caller and moves it to Ongoing. Logs the same 'assigned' message as
// PATCH .../status → ongoing, so the thread and status history read the
// same either way. Unlike that route it also works on an Ongoing ticket
// that has no assignee yet (legacy rows from before tickets.assigned_to).
// The UPDATE only matches while assigned_to IS NULL, so two people clicking
// Claim at once can't both win — the loser gets 409 with the winner's name.
// Deliberately doesn't touch staffLastViewedAt: claiming from the list
// isn't reading the thread, so an unread leader reply stays unread.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authorizeApi(request);
  if (auth instanceof NextResponse) return auth;
  const { session } = auth;

  const ticketId = Number((await params).id);
  if (!Number.isInteger(ticketId)) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  const db = getDb();
  const [ticket] = await db.select({ title: tickets.title }).from(tickets).where(eq(tickets.id, ticketId)).limit(1);
  if (!ticket || !canSettleTicket(session.permissions, ticket.title)) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  const [updated] = await db
    .update(tickets)
    .set({ status: 'ongoing', assignedTo: session.userId, updatedAt: new Date(), ...leaveWaitingFields() })
    .where(and(eq(tickets.id, ticketId), isNull(tickets.assignedTo), inArray(tickets.status, ['pending', 'ongoing', 'waiting_on_leader'])))
    .returning();

  if (!updated) {
    const [current] = await db
      .select({ status: tickets.status, assigneeName: users.name, assigneeUsername: users.username })
      .from(tickets)
      .leftJoin(users, eq(tickets.assignedTo, users.id))
      .where(eq(tickets.id, ticketId))
      .limit(1);
    const who = current?.assigneeName || current?.assigneeUsername;
    const error =
      current && isClosedStatus(current.status)
        ? 'This ticket is closed.'
        : who
          ? `Already claimed by ${who}.`
          : 'Could not claim this ticket.';
    return NextResponse.json({ error }, { status: 409 });
  }

  await db.insert(ticketMessages).values({
    ticketId,
    senderId: session.userId,
    senderRole: 'system',
    kind: 'assigned',
    message: `This ticket has been assigned to ${session.username}.`,
  });

  const [me] = await db.select({ name: users.name, username: users.username }).from(users).where(eq(users.id, session.userId)).limit(1);
  return NextResponse.json(
    { ticket: { id: updated.id, status: updated.status, assignedTo: updated.assignedTo, assigneeName: me?.name || me?.username || session.username } },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
