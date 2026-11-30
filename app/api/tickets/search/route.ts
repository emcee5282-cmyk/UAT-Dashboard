import { NextRequest, NextResponse } from 'next/server';
import { and, eq, ilike, inArray } from 'drizzle-orm';
import { getDb } from '@/app/lib/db/client';
import { ticketMessages, tickets } from '@/app/lib/db/schema';
import { authorizeApi } from '@/app/lib/auth/guard';
import { can, queueTitlesFor } from '@/app/lib/auth/permissions';

// Staff queue search over chat text (e.g. a TXN ID pasted into the thread).
// Returns only the matching ticket ids — the queue page already has every
// ticket row and does its own leader / ticket / agent-code matching, so
// message bodies never need to ship with the list. Case-insensitive
// "contains"; % and _ in the query are matched literally.
export async function GET(request: NextRequest) {
  const auth = await authorizeApi(request);
  if (auth instanceof NextResponse) return auth;
  const { session } = auth;
  if (can(session.permissions, 'tickets.raise')) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const q = (request.nextUrl.searchParams.get('q') ?? '').trim().slice(0, 100);
  const visibleTitles = queueTitlesFor(session.permissions);
  if (q.length < 2 || visibleTitles.length === 0) {
    return NextResponse.json({ ids: [] }, { headers: { 'Cache-Control': 'no-store' } });
  }

  const pattern = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const db = getDb();
  const rows = await db
    .selectDistinct({ id: ticketMessages.ticketId })
    .from(ticketMessages)
    .innerJoin(tickets, eq(ticketMessages.ticketId, tickets.id))
    .where(and(ilike(ticketMessages.message, pattern), inArray(tickets.title, visibleTitles)));

  return NextResponse.json({ ids: rows.map((r) => r.id) }, { headers: { 'Cache-Control': 'no-store' } });
}
