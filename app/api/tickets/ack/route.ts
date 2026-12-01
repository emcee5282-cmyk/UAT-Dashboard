import { NextRequest, NextResponse } from 'next/server';
import { inArray } from 'drizzle-orm';
import { getDb } from '@/app/lib/db/client';
import { tickets } from '@/app/lib/db/schema';
import { authorizeApi } from '@/app/lib/auth/guard';
import { can, canSettleTicket, canViewQueueTicket } from '@/app/lib/auth/permissions';
import { ackTicketRead, markTeamRead } from '@/app/lib/ticketReadState';
import { touchPresenceSoon } from '@/app/lib/presence';

// Receipts from the recipient's own client (see app/lib/ticketReadState.ts):
//   delivered — these messages were fetched AND rendered here
//   read      — the newest message was on screen (bottom of the thread)
//   opened    — staff only: the ticket was opened up to this id (clears
//               the queue's per-team unread dot; settlers only)
// Batched so the ticket lists can ack every row in one request.
// Body: { acks: [{ ticketId, delivered?, read?, opened? }] } — ids only
// ever move a pointer forward; tickets the caller can't see are skipped.
type Ack = { ticketId?: unknown; delivered?: unknown; read?: unknown; opened?: unknown };

const posInt = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : null);

export async function POST(request: NextRequest) {
  const auth = await authorizeApi(request);
  if (auth instanceof NextResponse) return auth;
  const { session } = auth;

  let body: { acks?: Ack[] };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  }
  const acks = Array.isArray(body.acks) ? body.acks.slice(0, 200) : [];
  const ids = [...new Set(acks.map((a) => posInt(a.ticketId)).filter((n): n is number => n != null))];
  if (ids.length === 0) return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
  // Acks are only sent from a visible page (opening / reading a ticket,
  // rendering the list) — that counts as being active.
  touchPresenceSoon(session.userId);

  const isStaff = !can(session.permissions, 'tickets.raise');
  const rows = await getDb().select({ id: tickets.id, createdBy: tickets.createdBy, title: tickets.title }).from(tickets).where(inArray(tickets.id, ids));
  const byId = new Map(rows.map((t) => [t.id, t]));

  for (const a of acks) {
    const t = byId.get(posInt(a.ticketId) ?? -1);
    if (!t || (isStaff ? !canViewQueueTicket(session.permissions, t.title) : t.createdBy !== session.userId)) continue;
    const delivered = posInt(a.delivered);
    const read = posInt(a.read);
    if (delivered || read) await ackTicketRead({ ticketId: t.id, userId: session.userId, side: isStaff ? 'staff' : 'leader', delivered, read });
    const opened = posInt(a.opened);
    // A read-only look (Supervisor) doesn't clear the handling team's dot.
    if (opened && isStaff && canSettleTicket(session.permissions, t.title)) await markTeamRead(t.id, session.userId, opened);
  }
  return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
}
