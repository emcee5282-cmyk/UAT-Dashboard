import { NextRequest, NextResponse } from 'next/server';
import { and, eq, isNull, ne } from 'drizzle-orm';
import { getDb } from '@/app/lib/db/client';
import { ticketAttachments, ticketMessages, tickets } from '@/app/lib/db/schema';
import { ackTicketRead, markTeamRead } from '@/app/lib/ticketReadState';
import { touchPresenceSoon } from '@/app/lib/presence';
import { authorizeApi } from '@/app/lib/auth/guard';
import { can, canSettleTicket, canViewQueueTicket } from '@/app/lib/auth/permissions';
import { isClosedStatus } from '@/app/lib/ticketKinds';
import { ticketForCaller } from '@/app/lib/ticketAccess';
import { loadChatMessages } from '@/app/lib/ticketMessagesQuery';
import { leaveWaitingFields } from '@/app/lib/services/ticketAutoStatusService';

// Cursor-paged chat (id cursors, never offset):
//   ?limit=30              latest 30
//   ?before_id=X&limit=30  30 older than X
//   ?after_id=Y            everything newer than Y (polling; up to 200)
// → { messages: [...oldest→newest], has_more } — has_more means "more
// older" for latest/before_id and "more newer" for after_id. Same access
// rule and leader redaction as GET /api/tickets/:id; no image bytes.
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authorizeApi(request);
  if (auth instanceof NextResponse) return auth;
  const access = await ticketForCaller(auth.session, Number((await params).id));
  if (!access) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const sp = request.nextUrl.searchParams;
  const num = (k: string) => {
    const v = sp.get(k);
    if (v == null || v === '') return undefined;
    const n = Number(v);
    return Number.isInteger(n) && n >= 0 ? n : NaN;
  };
  const beforeId = num('before_id');
  const afterId = num('after_id');
  const limit = num('limit');
  if ([beforeId, afterId, limit].some((n) => Number.isNaN(n)) || (beforeId != null && afterId != null)) {
    return NextResponse.json({ error: 'Use before_id or after_id (whole numbers), not both.' }, { status: 400 });
  }
  const page = await loadChatMessages({
    ticketId: access.ticket.id,
    isStaff: access.isStaff,
    beforeId,
    afterId,
    limit: afterId != null ? (limit ?? 200) : limit,
  });
  return NextResponse.json({ messages: page.messages, has_more: page.hasMore }, { headers: { 'Cache-Control': 'no-store' } });
}

// Messages are a permanent record: nobody can delete one, from any page.
export function DELETE() {
  return NextResponse.json({ error: 'Messages cannot be deleted.' }, { status: 405, headers: { Allow: 'POST' } });
}

// Leaders can only post to their own ticket; staff/admin can post to any
// ticket (cross-leader queue, see /staff/tickets — admin now shares the
// staff queue, see middleware.ts). senderRole always matches the caller's
// own session role — never client-supplied. Admin posts are recorded as
// 'staff' (no separate 'admin' value in ticketMessageSenderRoleEnum —
// admin is treated as staff-equivalent for this feature's data model).
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authorizeApi(request);
  if (auth instanceof NextResponse) return auth;
  const { session } = auth;

  const ticketId = Number((await params).id);
  if (!Number.isInteger(ticketId)) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  const db = getDb();
  const isStaff = !can(session.permissions, 'tickets.raise');
  const [ticket] = await db
    .select({ createdBy: tickets.createdBy, status: tickets.status, title: tickets.title })
    .from(tickets)
    .where(eq(tickets.id, ticketId))
    .limit(1);
  if (!ticket || (isStaff ? !canViewQueueTicket(session.permissions, ticket.title) : ticket.createdBy !== session.userId)) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  // Staff may only reply on tickets their role settles (Supervisor is read-only).
  if (isStaff && !canSettleTicket(session.permissions, ticket.title)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  // A settled/rejected ticket's composer is closed client-side, but that's
  // UI-only — enforce it here too so a stale tab (or a direct API call)
  // can't post into a conversation that's already locked (see PATCH
  // .../status's own matching guard).
  if (isClosedStatus(ticket.status)) {
    return NextResponse.json({ error: 'This ticket is closed — the conversation is no longer open.' }, { status: 400 });
  }

  let body: { message?: string; attachmentId?: number; attachmentData?: string; attachmentMimeType?: string; attachmentName?: string; replyToId?: number };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  }

  const message = (body.message ?? '').toString().trim();

  // Image-only attachments (Photo/Camera picker) — stored inline as base64,
  // no object storage configured for this project. Documents from the same
  // picker are intentionally not accepted here; no viewer exists for them
  // yet (composer-preview-only, per the redesign's flagged backend gap).
  let attachmentData: string | null = null;
  let attachmentMimeType: string | null = null;
  let attachmentName: string | null = null;
  if (body.attachmentData) {
    const mimeType = (body.attachmentMimeType ?? '').toString();
    if (!mimeType.startsWith('image/')) {
      return NextResponse.json({ error: 'Only image attachments are supported.' }, { status: 400 });
    }
    // ~5MB raw file cap, checked against the inflated base64 length
    // (base64 runs ~4/3 the size of the original bytes).
    if (body.attachmentData.length > 5 * 1024 * 1024 * 1.34) {
      return NextResponse.json({ error: 'Image is too large (max 5MB).' }, { status: 400 });
    }
    attachmentData = body.attachmentData;
    attachmentMimeType = mimeType;
    attachmentName = (body.attachmentName ?? 'image').toString().slice(0, 255);
  }

  // New-style image: uploaded first (POST .../attachments) by this same
  // person, to this ticket, and not used by another message yet.
  let attachmentId: number | null = null;
  if (body.attachmentId != null && !attachmentData) {
    const id = Number(body.attachmentId);
    const [att] = Number.isInteger(id)
      ? await db
          .select({ id: ticketAttachments.id })
          .from(ticketAttachments)
          .where(and(eq(ticketAttachments.id, id), eq(ticketAttachments.ticketId, ticketId), eq(ticketAttachments.uploadedBy, session.userId), isNull(ticketAttachments.messageId)))
          .limit(1)
      : [];
    if (!att) return NextResponse.json({ error: 'That image upload is no longer available — attach it again.' }, { status: 400 });
    attachmentId = att.id;
  }

  if (!message && !attachmentData && !attachmentId) {
    return NextResponse.json({ error: 'Message cannot be empty.' }, { status: 400 });
  }

  // Optional quoted reply (migration 0057): must be a person-typed chat
  // message (leader or staff, never a system row) in this same ticket.
  let replyToId: number | null = null;
  if (body.replyToId != null) {
    const rid = Number(body.replyToId);
    const [target] = Number.isInteger(rid)
      ? await db
          .select({ id: ticketMessages.id })
          .from(ticketMessages)
          .where(and(eq(ticketMessages.id, rid), eq(ticketMessages.ticketId, ticketId), ne(ticketMessages.senderRole, 'system')))
          .limit(1)
      : [];
    if (!target) return NextResponse.json({ error: 'The message you replied to is not in this ticket.' }, { status: 400 });
    replyToId = target.id;
  }

  const [created] = await db
    .insert(ticketMessages)
    .values({
      ticketId,
      senderId: session.userId,
      senderRole: isStaff ? 'staff' : 'leader',
      message,
      attachmentData,
      attachmentMimeType,
      attachmentName,
      attachmentId,
      replyToId,
    })
    .returning();
  if (attachmentId) {
    await db.update(ticketAttachments).set({ messageId: created.id }).where(eq(ticketAttachments.id, attachmentId));
  }

  // Posting counts as viewing — no unread flag for a message this side just
  // sent themselves.
  await db
    .update(tickets)
    .set(isStaff ? { staffLastViewedAt: new Date() } : { lastViewedAt: new Date() })
    .where(eq(tickets.id, ticketId));

  // A staff reply on a still-Pending ticket counts as staff picking it up —
  // same auto-claim semantics as manually hitting "Mark Ongoing" (PATCH
  // .../status), reusing its exact 'assigned' log convention so
  // deriveStatusHistory() on the client renders it identically either way.
  let statusLogMessage: typeof created | null = null;
  if (isStaff && ticket.status === 'pending') {
    await db.update(tickets).set({ status: 'ongoing', assignedTo: session.userId, updatedAt: new Date() }).where(eq(tickets.id, ticketId));
    [statusLogMessage] = await db
      .insert(ticketMessages)
      .values({
        ticketId,
        senderId: session.userId,
        senderRole: 'system',
        kind: 'assigned',
        message: `This ticket has been assigned to ${session.username}.`,
      })
      .returning();
  }

  // The leader answering a Waiting on leader ticket hands it back to the
  // team: auto-return to Ongoing, assignee unchanged. Logged as its own
  // 'leader_replied' kind (hidden from leaders, see app/lib/ticketKinds.ts)
  // rather than "Status changed to … by X", which the staff detail page's
  // status history would label as a staff action.
  if (!isStaff && ticket.status === 'waiting_on_leader') {
    // Clears waiting_since / close_warning_sent_at and banks the waiting
    // time (the queue's Overdue clock skips it).
    await db.update(tickets).set({ status: 'ongoing', updatedAt: new Date(), ...leaveWaitingFields() }).where(eq(tickets.id, ticketId));
    await db.insert(ticketMessages).values({
      ticketId,
      senderId: session.userId,
      senderRole: 'system',
      kind: 'leader_replied',
      message: 'Leader replied — status returned to Ongoing.',
    });
  }

  // Everything from this message on, in the chat's shape (the same rows the
  // next after_id poll would return — merged by id, so never doubled).
  const posted = (await loadChatMessages({ ticketId, isStaff, afterId: created.id - 1, limit: 20 })).messages;

  // The sender has obviously read everything up to what they just posted
  // (incl. the system row their post produced). A settler's post also
  // counts as the team having opened it.
  const upTo = Math.max(created.id, ...posted.map((m) => m.id));
  await ackTicketRead({ ticketId, userId: session.userId, side: isStaff ? 'staff' : 'leader', read: upTo });
  if (isStaff) await markTeamRead(ticketId, session.userId, upTo);
  touchPresenceSoon(session.userId);

  return NextResponse.json(
    {
      message: posted.find((m) => m.id === created.id) ?? created,
      statusLogMessage: statusLogMessage ? (posted.find((m) => m.id === statusLogMessage.id) ?? statusLogMessage) : null,
      // Same shape as GET .../messages, for the paged chat to merge by id.
      messages: posted,
      autoStatus: statusLogMessage ? 'ongoing' : null },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
