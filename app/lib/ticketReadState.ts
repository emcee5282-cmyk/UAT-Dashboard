import { sql } from 'drizzle-orm';
import { getDb } from '@/app/lib/db/client';

// Ticket chat read state, by message id (migration 0055).
//
// Per person (ticket_reads): last_delivered_message_id = their client has
// received and rendered up to here (acked by that client, never set by a
// server GET); last_read_message_id = the newest message was on their
// screen. Both only move forward, and are capped at the ticket's real
// newest id so a client can't ack the future.
//
// Per team (tickets.staff_read_message_id): the staff queue's unread dot.
// Advanced when a settling staff member opens the ticket (or posts / acts
// on it); staff_read_by / staff_read_at feed the queue's "Seen by".

const MAX_ID = 2147483647;

export async function ackTicketRead(opts: {
  ticketId: number;
  userId: number;
  side: 'leader' | 'staff';
  delivered?: number | null;
  read?: number | null;
}) {
  const read = opts.read != null && opts.read > 0 ? Math.min(opts.read, MAX_ID) : null;
  // Read implies delivered.
  const deliveredRaw = Math.max(opts.delivered ?? 0, read ?? 0);
  const delivered = deliveredRaw > 0 ? Math.min(deliveredRaw, MAX_ID) : null;
  if (delivered == null) return;
  await getDb().execute(sql`
    WITH cap AS (SELECT max(id) AS max_id FROM ticket_messages WHERE ticket_id = ${opts.ticketId})
    INSERT INTO ticket_reads AS tr (ticket_id, user_id, side, last_delivered_message_id, last_read_message_id, delivered_at, seen_at, updated_at)
    SELECT ${opts.ticketId}, ${opts.userId}, ${opts.side},
           LEAST(${delivered}::int, cap.max_id),
           -- (LEAST ignores NULLs — a delivered-only ack must not read.)
           CASE WHEN ${read}::int IS NULL THEN NULL ELSE LEAST(${read}::int, cap.max_id) END,
           now(),
           CASE WHEN ${read}::int IS NULL THEN NULL ELSE now() END,
           now()
    FROM cap WHERE cap.max_id IS NOT NULL
    ON CONFLICT (ticket_id, user_id) DO UPDATE SET
      last_delivered_message_id = GREATEST(COALESCE(tr.last_delivered_message_id, 0), COALESCE(excluded.last_delivered_message_id, 0)),
      delivered_at = CASE WHEN COALESCE(excluded.last_delivered_message_id, 0) > COALESCE(tr.last_delivered_message_id, 0) THEN now() ELSE tr.delivered_at END,
      last_read_message_id = NULLIF(GREATEST(COALESCE(tr.last_read_message_id, 0), COALESCE(excluded.last_read_message_id, 0)), 0),
      seen_at = CASE WHEN COALESCE(excluded.last_read_message_id, 0) > COALESCE(tr.last_read_message_id, 0) THEN now() ELSE tr.seen_at END,
      updated_at = now()
    WHERE COALESCE(excluded.last_delivered_message_id, 0) > COALESCE(tr.last_delivered_message_id, 0)
       OR COALESCE(excluded.last_read_message_id, 0) > COALESCE(tr.last_read_message_id, 0)
  `);
}

// upTo omitted = everything currently in the thread.
export async function markTeamRead(ticketId: number, userId: number, upTo: number = MAX_ID) {
  await getDb().execute(sql`
    UPDATE tickets t SET
      staff_read_message_id = LEAST(${Math.min(upTo, MAX_ID)}::int, m.max_id),
      staff_read_by = ${userId},
      staff_read_at = now(),
      staff_last_viewed_at = now()
    FROM (SELECT max(id) AS max_id FROM ticket_messages WHERE ticket_id = ${ticketId}) m
    WHERE t.id = ${ticketId} AND m.max_id IS NOT NULL
      AND COALESCE(t.staff_read_message_id, 0) < LEAST(${Math.min(upTo, MAX_ID)}::int, m.max_id)
  `);
}
