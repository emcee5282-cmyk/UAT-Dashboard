import { NextRequest, NextResponse } from 'next/server';
import { and, eq, isNull } from 'drizzle-orm';
import { getDb } from '@/app/lib/db/client';
import { ticketAttachments, ticketMessages, ticketReads, tickets } from '@/app/lib/db/schema';
import { authorizeApi } from '@/app/lib/auth/guard';
import { can, canSettleTicket, canViewQueueTicket } from '@/app/lib/auth/permissions';
import { isClosedStatus } from '@/app/lib/ticketKinds';
import { withAttachmentUrl } from '@/app/lib/ticketAccess';
import { leaveWaitingFields } from '@/app/lib/services/ticketAutoStatusService';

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

  let body: { message?: string; attachmentId?: number; attachmentData?: string; attachmentMimeType?: string; attachmentName?: string };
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
  const postedAt = new Date();
  await db
    .insert(ticketReads)
    .values({ ticketId, userId: session.userId, side: isStaff ? 'staff' : 'leader', deliveredAt: postedAt, seenAt: postedAt })
    .onConflictDoUpdate({ target: [ticketReads.ticketId, ticketReads.userId], set: { deliveredAt: postedAt, seenAt: postedAt } });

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

  return NextResponse.json(
    { message: withAttachmentUrl(created), statusLogMessage, autoStatus: statusLogMessage ? 'ongoing' : null },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
