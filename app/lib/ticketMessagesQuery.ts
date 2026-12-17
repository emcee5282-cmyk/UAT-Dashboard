import { and, asc, desc, eq, gt, inArray, isNull, lt, notInArray, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { getDb } from '@/app/lib/db/client';
import { ticketAttachments, ticketMessages, users } from '@/app/lib/db/schema';
import { LEADER_HIDDEN_KINDS, leaderFacingMessageText } from '@/app/lib/ticketKinds';

// One place that reads a ticket's chat for a viewer — used by the paged
// GET /api/tickets/:id/messages and the full-thread GET /api/tickets/:id.
//
// - Only the fields the chat UI needs. Never the image bytes: old inline
//   base64 images are detected with `attachment_data IS NOT NULL` (the
//   column itself is never selected) and served by URL.
// - Leader redaction happens in SQL (hidden kinds filtered before LIMIT, so
//   a page is always full) plus the same text rewrites as before.
// - Cursors are message ids (ticket_messages_ticket_id_id_idx).

export const MESSAGE_PAGE_DEFAULT = 30;
export const MESSAGE_PAGE_MAX = 200;

export type ChatMessage = {
  id: number;
  senderId: number;
  senderRole: 'leader' | 'staff' | 'system';
  senderName?: string | null;
  message: string;
  kind: string | null;
  attachmentName: string | null;
  attachmentUrl: string | null;
  thumbUrl: string | null;
  imageWidth: number | null;
  imageHeight: number | null;
  // Messenger-style quoted reply (migration 0057): the message this one
  // answers — short preview only. senderName is staff-only, like above.
  replyTo: { id: number; senderRole: 'leader' | 'staff' | 'system'; senderName?: string | null; text: string; hasImage: boolean } | null;
  createdAt: Date;
};

const sender = alias(users, 'msg_sender');
const replyMsg = alias(ticketMessages, 'reply_msg');
const replySender = alias(users, 'reply_sender');
const REPLY_PREVIEW_CHARS = 140;

type Page = { messages: ChatMessage[]; hasMore: boolean };

export async function loadChatMessages(opts: {
  ticketId: number;
  isStaff: boolean;
  // Exactly one mode: latest `limit` (neither cursor), older than beforeId,
  // newer than afterId, or the whole thread (all: true).
  beforeId?: number;
  afterId?: number;
  limit?: number;
  all?: boolean;
}): Promise<Page> {
  const { ticketId, isStaff } = opts;
  const limit = Math.min(Math.max(opts.limit ?? MESSAGE_PAGE_DEFAULT, 1), MESSAGE_PAGE_MAX);
  const where: (SQL | undefined)[] = [eq(ticketMessages.ticketId, ticketId)];
  if (!isStaff) where.push(or(isNull(ticketMessages.kind), notInArray(ticketMessages.kind, [...LEADER_HIDDEN_KINDS])));
  if (opts.beforeId != null) where.push(lt(ticketMessages.id, opts.beforeId));
  if (opts.afterId != null) where.push(gt(ticketMessages.id, opts.afterId));

  // after_id and "all" read forward; latest / before_id read backward from
  // the newest and are flipped to oldest→newest below.
  const forward = opts.all || opts.afterId != null;
  const query = getDb()
    .select({
      id: ticketMessages.id,
      senderId: ticketMessages.senderId,
      senderRole: ticketMessages.senderRole,
      senderUserName: sender.name,
      senderUsername: sender.username,
      message: ticketMessages.message,
      kind: ticketMessages.kind,
      attachmentId: ticketMessages.attachmentId,
      attachmentName: ticketMessages.attachmentName,
      hasInlineImage: sql<boolean>`(${ticketMessages.attachmentData} IS NOT NULL AND ${ticketMessages.attachmentMimeType} LIKE 'image/%')`,
      attName: ticketAttachments.fileName,
      hasThumb: sql<boolean>`(${ticketAttachments.thumbData} IS NOT NULL)`,
      width: ticketAttachments.width,
      height: ticketAttachments.height,
      replyId: replyMsg.id,
      replyRole: replyMsg.senderRole,
      replyText: sql<string | null>`left(${replyMsg.message}, ${REPLY_PREVIEW_CHARS})`,
      replyHasImage: sql<boolean>`(${replyMsg.attachmentId} IS NOT NULL OR (${replyMsg.attachmentData} IS NOT NULL AND ${replyMsg.attachmentMimeType} LIKE 'image/%'))`,
      replySenderName: replySender.name,
      replySenderUsername: replySender.username,
      createdAt: ticketMessages.createdAt,
    })
    .from(ticketMessages)
    .leftJoin(sender, eq(sender.id, ticketMessages.senderId))
    .leftJoin(ticketAttachments, eq(ticketAttachments.id, ticketMessages.attachmentId))
    .leftJoin(replyMsg, eq(replyMsg.id, ticketMessages.replyToId))
    .leftJoin(replySender, eq(replySender.id, replyMsg.senderId))
    .where(and(...where))
    .orderBy(forward ? asc(ticketMessages.id) : desc(ticketMessages.id));
  const rows = opts.all ? await query : await query.limit(limit + 1);

  const hasMore = !opts.all && rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  if (!forward) page.reverse();

  return {
    hasMore,
    messages: page.map((r) => {
      const attachmentUrl = r.attachmentId ? `/api/tickets/attachments/${r.attachmentId}` : r.hasInlineImage ? `/api/tickets/attachments/m${r.id}` : null;
      return {
        id: r.id,
        senderId: r.senderId,
        senderRole: r.senderRole,
        ...(isStaff ? { senderName: r.senderRole === 'system' ? null : r.senderUserName || r.senderUsername || null } : {}),
        message: isStaff ? r.message : leaderFacingMessageText(r.kind, r.message),
        kind: r.kind,
        attachmentName: r.attachmentName ?? r.attName ?? null,
        attachmentUrl,
        thumbUrl: attachmentUrl && r.hasThumb ? `${attachmentUrl}?thumb=1` : attachmentUrl,
        imageWidth: r.width ?? null,
        imageHeight: r.height ?? null,
        replyTo:
          r.replyId != null && r.replyRole
            ? {
                id: r.replyId,
                senderRole: r.replyRole,
                ...(isStaff ? { senderName: r.replySenderName || r.replySenderUsername || null } : {}),
                text: r.replyText ?? '',
                hasImage: !!r.replyHasImage,
              }
            : null,
        createdAt: r.createdAt,
      };
    }),
  };
}

// Status history needs every status-change row, not just the loaded page —
// system rows are few, so they're sent separately (staff only).
export async function loadSystemEvents(ticketId: number) {
  return getDb()
    .select({ id: ticketMessages.id, kind: ticketMessages.kind, message: ticketMessages.message, createdAt: ticketMessages.createdAt })
    .from(ticketMessages)
    .where(and(eq(ticketMessages.ticketId, ticketId), eq(ticketMessages.senderRole, 'system')))
    .orderBy(asc(ticketMessages.id));
}

// Newest person-typed message from the given side(s) — for the delivered
// receipt, without reading the thread.
export async function newestMessageAt(ticketId: number, roles: ('leader' | 'staff')[]): Promise<Date | null> {
  const [row] = await getDb()
    .select({ at: sql<string | null>`max(${ticketMessages.createdAt})` })
    .from(ticketMessages)
    .where(and(eq(ticketMessages.ticketId, ticketId), inArray(ticketMessages.senderRole, roles)));
  return row?.at ? new Date(row.at) : null;
}
