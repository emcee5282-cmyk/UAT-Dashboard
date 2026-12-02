import { eq } from 'drizzle-orm';
import { getDb } from '@/app/lib/db/client';
import { tickets } from '@/app/lib/db/schema';
import { can, canSettleTicket, canViewQueueTicket } from '@/app/lib/auth/permissions';
import type { SessionPayload } from '@/app/lib/auth/session';

// Shared visibility rule for the per-ticket routes added with the detail
// redesign (attachments, notes, assignee, reopen) — same rule as GET
// /api/tickets/:id: leaders only their own ticket, staff the titles their
// role views. null = treat as 404 (don't reveal which ids exist).
export type TicketRow = typeof tickets.$inferSelect;

export async function ticketForCaller(session: SessionPayload, ticketId: number) {
  if (!Number.isInteger(ticketId)) return null;
  const isStaff = !can(session.permissions, 'tickets.raise');
  const [ticket] = await getDb().select().from(tickets).where(eq(tickets.id, ticketId)).limit(1);
  if (!ticket) return null;
  if (isStaff ? !canViewQueueTicket(session.permissions, ticket.title) : ticket.createdBy !== session.userId) return null;
  return { ticket, isStaff, canSettle: isStaff && canSettleTicket(session.permissions, ticket.title) };
}

// Thread payloads carry this URL, never image bytes. Messages from before
// migration 0053 still hold inline base64 — "m<messageId>" serves those.
export function attachmentUrlFor(m: { id: number; attachmentId: number | null; attachmentData: string | null }): string | null {
  if (m.attachmentId) return `/api/tickets/attachments/${m.attachmentId}`;
  if (m.attachmentData) return `/api/tickets/attachments/m${m.id}`;
  return null;
}

// Strips the inline bytes and adds attachmentUrl.
export function withAttachmentUrl<M extends { id: number; attachmentId: number | null; attachmentData: string | null }>(m: M) {
  const { attachmentData, ...rest } = m;
  void attachmentData;
  return { ...rest, attachmentUrl: attachmentUrlFor(m) };
}
