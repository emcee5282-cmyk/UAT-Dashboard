import { NextRequest, NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';
import { getDb } from '@/app/lib/db/client';
import { leaders, ticketMessages, tickets, users } from '@/app/lib/db/schema';
import { authorizeApi } from '@/app/lib/auth/guard';
import { ticketForCaller } from '@/app/lib/ticketAccess';
import { ackTicketRead } from '@/app/lib/ticketReadState';

// The leader reopens their own Closed – No response ticket → Ongoing
// (assignee unchanged). Only that status — Settled / Rejected stay final.
// Logged as a 'reopened' row (visible to both sides); the auto-status sweep
// measures its 5-minute rule from this point, so a reopened ticket isn't
// sent straight back to Waiting on leader by the old staff message.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authorizeApi(request);
  if (auth instanceof NextResponse) return auth;
  const { session } = auth;
  const access = await ticketForCaller(session, Number((await params).id));
  if (!access || access.isStaff) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const db = getDb();
  const [updated] = await db
    .update(tickets)
    .set({ status: 'ongoing', updatedAt: new Date(), lastViewedAt: new Date(), waitingSince: null, closeWarningSentAt: null })
    .where(and(eq(tickets.id, access.ticket.id), eq(tickets.status, 'closed_no_response')))
    .returning({ id: tickets.id, status: tickets.status });
  if (!updated) return NextResponse.json({ error: 'Only a ticket closed for no response can be reopened.' }, { status: 400 });

  const [who] = await db
    .select({ leaderName: leaders.name, name: users.name, username: users.username })
    .from(users)
    .leftJoin(leaders, eq(users.leaderId, leaders.id))
    .where(eq(users.id, session.userId))
    .limit(1);
  const name = who?.leaderName || who?.name || who?.username || session.username;

  const [logEntry] = await db
    .insert(ticketMessages)
    .values({ ticketId: access.ticket.id, senderId: session.userId, senderRole: 'system', kind: 'reopened', message: `Reopened by ${name}.` })
    .returning();

  await ackTicketRead({ ticketId: access.ticket.id, userId: session.userId, side: 'leader', read: logEntry.id });
  return NextResponse.json({ ticket: updated, message: logEntry }, { headers: { 'Cache-Control': 'no-store' } });
}
