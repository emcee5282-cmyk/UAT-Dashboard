import { asc, eq } from 'drizzle-orm';
import { getDb } from '@/app/lib/db/client';
import { ticketNotes, users } from '@/app/lib/db/schema';

// Internal notes helpers shared by the notes routes and GET /api/tickets/:id.
export const MAX_NOTE_LENGTH = 2000;

export async function listNotes(ticketId: number) {
  return getDb()
    .select({
      id: ticketNotes.id,
      authorId: ticketNotes.authorId,
      authorName: users.name,
      authorUsername: users.username,
      body: ticketNotes.body,
      createdAt: ticketNotes.createdAt,
      editedAt: ticketNotes.editedAt,
    })
    .from(ticketNotes)
    .leftJoin(users, eq(users.id, ticketNotes.authorId))
    .where(eq(ticketNotes.ticketId, ticketId))
    .orderBy(asc(ticketNotes.createdAt), asc(ticketNotes.id));
}
