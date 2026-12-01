import { NextRequest, NextResponse } from 'next/server';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { getDb } from '@/app/lib/db/client';
import { agents, leaders, ticketMessages, ticketReads, tickets, users } from '@/app/lib/db/schema';
import { authorizeApi } from '@/app/lib/auth/guard';
import { can, canSettleTicket, canViewQueueTicket } from '@/app/lib/auth/permissions';
import { LEADER_HIDDEN_KINDS, leaderFacingMessageText, leaderFacingStatus } from '@/app/lib/ticketKinds';
import { withAttachmentUrl } from '@/app/lib/ticketAccess';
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

  const rawMessages = await db
    .select()
    .from(ticketMessages)
    .where(eq(ticketMessages.ticketId, ticketId))
    .orderBy(asc(ticketMessages.createdAt), asc(ticketMessages.id));

  // A leader must never learn which staff member claimed their ticket —
  // redacted here, server-side, so the name never leaves in the JSON
  // response at all (not just hidden by the client's render logic, which a
  // network-tab inspection would defeat). Staff/admin get the row as-is,
  // now including a resolved senderName (for the message-bubble avatar/name
  // treatment) — gated behind the same isStaff check as everything else on
  // this redaction boundary, so a leader caller never receives it either.
  let messages;
  if (isStaff) {
    const senderIds = [...new Set(rawMessages.filter((m) => m.senderRole !== 'system').map((m) => m.senderId))];
    const senderUsers =
      senderIds.length > 0 ? await db.select({ id: users.id, name: users.name, username: users.username }).from(users).where(inArray(users.id, senderIds)) : [];
    const senderNameById = new Map(senderUsers.map((u) => [u.id, u.name || u.username]));
    messages = rawMessages.map((m) => ({ ...withAttachmentUrl(m), senderName: m.senderRole === 'system' ? null : (senderNameById.get(m.senderId) ?? null) }));
  } else {
    messages = rawMessages
      .filter((m) => !(m.kind && LEADER_HIDDEN_KINDS.has(m.kind)))
      .map((m) => ({ ...withAttachmentUrl(m), message: leaderFacingMessageText(m.kind, m.message) }));
  }

  // Delivered: the newest person-typed message from the OTHER side. Only
  // written when it's newer than what's stored (conditional upsert — the
  // WHERE makes an up-to-date row a no-op).
  const mySide = isStaff ? 'staff' : 'leader';
  let newestFromOtherSide: Date | null = null;
  for (const m of rawMessages) {
    if (m.senderRole !== 'system' && m.senderRole !== mySide) newestFromOtherSide = m.createdAt;
  }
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
      messages,
      ...(isStaff ? { readers, meId: session.userId } : {}),
      ...(notes ? { notes } : {}),
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
