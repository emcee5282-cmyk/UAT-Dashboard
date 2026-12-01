import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/app/lib/db/client';
import { ticketNotes } from '@/app/lib/db/schema';
import { authorizeApi } from '@/app/lib/auth/guard';
import { ticketForCaller } from '@/app/lib/ticketAccess';
import { MAX_NOTE_LENGTH, listNotes } from '@/app/lib/ticketNotes';

// Internal notes — settlers of this ticket's type only (never leaders, never
// the read-only Supervisor view). No delete; edit is author-only (PATCH
// .../notes/:noteId).
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authorizeApi(request);
  if (auth instanceof NextResponse) return auth;
  const access = await ticketForCaller(auth.session, Number((await params).id));
  if (!access || !access.canSettle) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  return NextResponse.json({ notes: await listNotes(access.ticket.id) }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authorizeApi(request);
  if (auth instanceof NextResponse) return auth;
  const { session } = auth;
  const access = await ticketForCaller(session, Number((await params).id));
  if (!access || !access.canSettle) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  let body: { body?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  }
  const text = typeof body.body === 'string' ? body.body.trim() : '';
  if (!text) return NextResponse.json({ error: 'Note cannot be empty.' }, { status: 400 });
  if (text.length > MAX_NOTE_LENGTH) return NextResponse.json({ error: `Note is too long (max ${MAX_NOTE_LENGTH} characters).` }, { status: 400 });

  await getDb().insert(ticketNotes).values({ ticketId: access.ticket.id, authorId: session.userId, body: text });
  return NextResponse.json({ notes: await listNotes(access.ticket.id) }, { headers: { 'Cache-Control': 'no-store' } });
}
