import { NextRequest, NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';
import { getDb } from '@/app/lib/db/client';
import { ticketNotes } from '@/app/lib/db/schema';
import { authorizeApi } from '@/app/lib/auth/guard';
import { ticketForCaller } from '@/app/lib/ticketAccess';
import { MAX_NOTE_LENGTH, listNotes } from '@/app/lib/ticketNotes';

// Edit an internal note — its author only (403 for anyone else). Sets
// edited_at. There is deliberately no DELETE.
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string; noteId: string }> }) {
  const auth = await authorizeApi(request);
  if (auth instanceof NextResponse) return auth;
  const { session } = auth;
  const { id, noteId } = await params;
  const access = await ticketForCaller(session, Number(id));
  if (!access || !access.canSettle) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const db = getDb();
  const [note] = await db
    .select({ authorId: ticketNotes.authorId })
    .from(ticketNotes)
    .where(and(eq(ticketNotes.id, Number(noteId)), eq(ticketNotes.ticketId, access.ticket.id)))
    .limit(1);
  if (!note) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (note.authorId !== session.userId) return NextResponse.json({ error: 'Only the author can edit this note.' }, { status: 403 });

  let body: { body?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  }
  const text = typeof body.body === 'string' ? body.body.trim() : '';
  if (!text) return NextResponse.json({ error: 'Note cannot be empty.' }, { status: 400 });
  if (text.length > MAX_NOTE_LENGTH) return NextResponse.json({ error: `Note is too long (max ${MAX_NOTE_LENGTH} characters).` }, { status: 400 });

  await db
    .update(ticketNotes)
    .set({ body: text, editedAt: new Date() })
    .where(and(eq(ticketNotes.id, Number(noteId)), eq(ticketNotes.authorId, session.userId)));
  return NextResponse.json({ notes: await listNotes(access.ticket.id) }, { headers: { 'Cache-Control': 'no-store' } });
}

export function DELETE() {
  return NextResponse.json({ error: 'Notes cannot be deleted.' }, { status: 405, headers: { Allow: 'PATCH' } });
}
