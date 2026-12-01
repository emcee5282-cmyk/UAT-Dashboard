import { NextRequest, NextResponse } from 'next/server';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { getDb } from '@/app/lib/db/client';
import { agents, leaders, ticketReads, tickets, users } from '@/app/lib/db/schema';
import { authorizeApi } from '@/app/lib/auth/guard';
import { can, canSettleTicket, canViewQueueTicket } from '@/app/lib/auth/permissions';
import { leaderFacingStatus } from '@/app/lib/ticketKinds';
import { loadChatMessages, loadSystemEvents, newestMessageAt } from '@/app/lib/ticketMessagesQuery';
import { listNotes } from '@/app/lib/ticketNotes';
import { sweepTicketAutoStatus } from '@/app/lib/services/ticketAutoStatusService';

// Ticket detail + full message thread. Leaders are scoped to their own
// ticket only; staff roles can view the ticket titles their role covers
// (see canViewQueueTicket in app/lib/auth/permissions.ts). Returns 404 (not 403)
// whenever access isn't allowed — same response as a nonexistent id, so a
// caller can't probe which ticket ids exist by watching for a different
// error code.
//
// Images: messages carry attachmentUrl only, never bytes (see
// app/lib/ticketAccess.ts). Read receipts: the one write this GET does is
// ticket_reads.delivered_at, and only when the thread holds a message from
// the other side newer than the stored value — not on every poll.
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authorizeApi(request);
  if (auth instanceof NextResponse) return auth;
  const { session } = auth;

  const ticketId = Number((await params).id);
  if (!Number.isInteger(ticketId)) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  // Auto Waiting on leader / warning / close — applied before reading so the
  // status shown is current (throttled, see ticketAutoStatusService.ts).
  await sweepTicketAutoStatus();

  const db = getDb();
  const isStaff = !can(session.permissions, 'tickets.raise');

  const [ticket] = await db.select().from(tickets).where(eq(tickets.id, ticketId)).limit(1);
  if (!ticket || (isStaff ? !canViewQueueTicket(session.permissions, ticket.title) : ticket.createdBy !== session.userId)) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  const canSettle = isStaff && canSettleTicket(session.permissions, ticket.title);

  const agentAndShopIds = [...(ticket.agentIds ?? []), ...(ticket.shopIds ?? [])];
  const resolvedAgents =
    agentAndShopIds.length > 0
      ? await db.select({ id: agents.id, agentCode: agents.agentCode }).from(agents).where(inArray(agents.id, agentAndShopIds))
      : [];
  const agentById = new Map(resolvedAgents.map((a) => [a.id, a.agentCode]));

  let leaderName: string | null = null;
  let submittedByUsername: string | null = null;
  let assigneeName: string | null = null;
  if (isStaff) {
    const [submitter] = await db
      .select({ username: users.username, leaderName: leaders.name })
      .from(users)
      .leftJoin(leaders, eq(users.leaderId, leaders.id))
      .where(eq(users.id, ticket.createdBy))
      .limit(1);
    leaderName = submitter?.leaderName ?? null;
    submittedByUsername = submitter?.username ?? null;
    if (ticket.assignedTo) {
      const [a] = await db.select({ name: users.name, username: users.username }).from(users).where(eq(users.id, ticket.assignedTo)).limit(1);
      assigneeName = a?.name || a?.username || null;
    }
  }

  // ?messages=none (the staff chat, which pages messages through GET
  // .../messages): no thread — just the system rows the status history
  // needs. Otherwise the whole thread (the leader page), byte-free.
  const withoutThread = request.nextUrl.searchParams.get('messages') === 'none';
  const messages = withoutThread ? undefined : (await loadChatMessages({ ticketId, isStaff, all: true })).messages;
  const events = withoutThread && isStaff ? await loadSystemEvents(ticketId) : undefined;

  // Delivered: the newest person-typed message from the OTHER side. Only
  // written when it's newer than what's stored (conditional upsert — the
  // WHERE makes an up-to-date row a no-op).
  const mySide = isStaff ? 'staff' : 'leader';
  const newestFromOtherSide = await newestMessageAt(ticketId, [isStaff ? 'leader' : 'staff']);
  if (newestFromOtherSide) {
    await db
      .insert(ticketReads)
      .values({ ticketId, userId: session.userId, side: mySide, deliveredAt: new Date() })
      .onConflictDoUpdate({
        target: [ticketReads.ticketId, ticketReads.userId],
        set: { deliveredAt: sql`now()` },
        setWhere: sql`${ticketReads.deliveredAt} IS NULL OR ${ticketReads.deliveredAt} < ${newestFromOtherSide.toISOString()}::timestamptz`,
      });
  }

  // Staff only: leader-side readers (ticks + "Seen by" on staff messages
  // count these only) and, for settlers, the internal notes.
  let readers: { userId: number; name: string; deliveredAt: Date | null; seenAt: Date | null }[] | undefined;
  let notes: Awaited<ReturnType<typeof listNotes>> | undefined;
  if (isStaff) {
    const rows = await db
      .select({ userId: ticketReads.userId, deliveredAt: ticketReads.deliveredAt, seenAt: ticketReads.seenAt, name: users.name, username: users.username, leaderName: leaders.name })
      .from(ticketReads)
      .innerJoin(users, eq(users.id, ticketReads.userId))
      .leftJoin(leaders, eq(users.leaderId, leaders.id))
      .where(and(eq(ticketReads.ticketId, ticketId), eq(ticketReads.side, 'leader')));
    readers = rows.map((r) => ({ userId: r.userId, name: r.leaderName || r.name || r.username, deliveredAt: r.deliveredAt, seenAt: r.seenAt }));
    if (canSettle) notes = await listNotes(ticketId);
  }

  // Same redaction boundary for the ticket row itself: a leader never
  // receives assignedTo (who claimed it), and sees Waiting on leader as
  // Ongoing (see app/lib/ticketKinds.ts).
  // Waiting timers would reveal the hidden Waiting on leader status.
  const { assignedTo, waitingSince, closeWarningSentAt, waitingAccumSeconds, ...leaderSafeTicket } = ticket;
  void assignedTo;
  void waitingSince;
  void closeWarningSentAt;
  void waitingAccumSeconds;
  const ticketForViewer = isStaff ? ticket : { ...leaderSafeTicket, status: leaderFacingStatus(ticket.status) };

  // Deliberately no "mark as seen" write here — viewing is an explicit act,
  // see POST /api/tickets/:id/view, fired only when the person clicks into
  // the thread or reply box with the tab visible.

  return NextResponse.json(
    {
      ticket: {
        ...ticketForViewer,
        agentCodes: (ticket.agentIds ?? []).map((id) => agentById.get(id) ?? String(id)),
        shopCodes: (ticket.shopIds ?? []).map((id) => agentById.get(id) ?? String(id)),
        ...(isStaff ? { leaderName, submittedByUsername, assigneeName, canSettle } : {}),
      },
      ...(messages ? { messages } : {}),
      ...(events ? { events } : {}),
      ...(isStaff ? { readers, meId: session.userId } : {}),
      ...(notes ? { notes } : {}),
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
