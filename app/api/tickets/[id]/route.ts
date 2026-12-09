import { NextRequest, NextResponse } from 'next/server';
import { eq, inArray } from 'drizzle-orm';
import { getDb } from '@/app/lib/db/client';
import { agents, leaders, ticketReads, tickets, users } from '@/app/lib/db/schema';
import { authorizeApi } from '@/app/lib/auth/guard';
import { can, canSettleTicket, canViewQueueTicket } from '@/app/lib/auth/permissions';
import { leaderFacingStatus } from '@/app/lib/ticketKinds';
import { loadChatMessages, loadSystemEvents } from '@/app/lib/ticketMessagesQuery';
import { listNotes } from '@/app/lib/ticketNotes';
import { leaderGroupPresence, type Presence } from '@/app/lib/presence';
import { sweepTicketAutoStatus } from '@/app/lib/services/ticketAutoStatusService';
import { getTicketFileMeta } from '@/app/lib/services/ticketFilesService';

// Ticket detail + full message thread. Leaders are scoped to their own
// ticket only; staff roles can view the ticket titles their role covers
// (see canViewQueueTicket in app/lib/auth/permissions.ts). Returns 404 (not 403)
// whenever access isn't allowed — same response as a nonexistent id, so a
// caller can't probe which ticket ids exist by watching for a different
// error code.
//
// Images: messages carry attachmentUrl only, never bytes (see
// app/lib/ticketAccess.ts). Read-only (receipts: see below).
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
  // Chat header presence of the submitting leader's group (staff only).
  let leaderPresence: Presence | null = null;
  if (isStaff) {
    const [submitter] = await db
      .select({ username: users.username, leaderName: leaders.name })
      .from(users)
      .leftJoin(leaders, eq(users.leaderId, leaders.id))
      .where(eq(users.id, ticket.createdBy))
      .limit(1);
    leaderName = submitter?.leaderName ?? null;
    submittedByUsername = submitter?.username ?? null;
    leaderPresence = await leaderGroupPresence(ticket.createdBy);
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

  // Receipts by message id (app/lib/ticketReadState.ts). This GET writes
  // nothing — delivered/read are acked by the recipient's client after it
  // renders (POST /api/tickets/ack). myReadId = this person's own read
  // pointer, for the chat's "Unread messages" divider. Staff get the
  // leader-side readers (ticks + "Seen by"); a leader only gets the team's
  // combined pointers (never names).
  const readRows = await db
    .select({
      userId: ticketReads.userId,
      side: ticketReads.side,
      deliveredId: ticketReads.lastDeliveredMessageId,
      readId: ticketReads.lastReadMessageId,
      deliveredAt: ticketReads.deliveredAt,
      seenAt: ticketReads.seenAt,
      name: users.name,
      username: users.username,
      leaderName: leaders.name,
    })
    .from(ticketReads)
    .innerJoin(users, eq(users.id, ticketReads.userId))
    .leftJoin(leaders, eq(users.leaderId, leaders.id))
    .where(eq(ticketReads.ticketId, ticketId));
  const myReadId = readRows.find((r) => r.userId === session.userId)?.readId ?? 0;
  let readers: { userId: number; name: string; deliveredId: number; readId: number; deliveredAt: Date | null; seenAt: Date | null }[] | undefined;
  let teamReceipt: { deliveredId: number; readId: number } | undefined;
  let notes: Awaited<ReturnType<typeof listNotes>> | undefined;
  if (isStaff) {
    readers = readRows
      .filter((r) => r.side === 'leader')
      .map((r) => ({ userId: r.userId, name: r.leaderName || r.name || r.username, deliveredId: r.deliveredId ?? 0, readId: r.readId ?? 0, deliveredAt: r.deliveredAt, seenAt: r.seenAt }));
    if (canSettle) notes = await listNotes(ticketId);
  } else {
    const staffRows = readRows.filter((r) => r.side === 'staff');
    teamReceipt = {
      deliveredId: Math.max(0, ...staffRows.map((r) => r.deliveredId ?? 0)),
      readId: Math.max(0, ...staffRows.map((r) => r.readId ?? 0)),
    };
  }

  // Same redaction boundary for the ticket row itself: a leader never
  // receives assignedTo (who claimed it), and sees Waiting on leader as
  // Ongoing (see app/lib/ticketKinds.ts).
  // Waiting timers would reveal the hidden Waiting on leader status.
  const { assignedTo, waitingSince, closeWarningSentAt, waitingAccumSeconds, replyUrgentBy, ...leaderSafeTicket } = ticket;
  void replyUrgentBy;
  void assignedTo;
  void waitingSince;
  void closeWarningSentAt;
  void waitingAccumSeconds;
  const ticketForViewer = isStaff ? ticket : { ...leaderSafeTicket, status: leaderFacingStatus(ticket.status) };

  return NextResponse.json(
    {
      ticket: {
        ...ticketForViewer,
        agentCodes: (ticket.agentIds ?? []).map((id) => agentById.get(id) ?? String(id)),
        shopCodes: (ticket.shopIds ?? []).map((id) => agentById.get(id) ?? String(id)),
        // 6+ shops template (migration 0059): name / count / size / removed only — never the bytes.
        // Optional extra: a failed lookup must never break the whole ticket.
        shopsFile:
          ticket.title === 'adding_new_account'
            ? await getTicketFileMeta(ticket.id).catch((err) => {
                console.error('[tickets] shops file lookup failed', ticket.id, err);
                return null;
              })
            : null,
        ...(isStaff ? { leaderName, submittedByUsername, assigneeName, canSettle, leaderPresence } : {}),
      },
      ...(messages ? { messages } : {}),
      ...(events ? { events } : {}),
      ...(isStaff ? { readers, meId: session.userId } : { teamReceipt }),
      myReadId,
      ...(notes ? { notes } : {}),
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
