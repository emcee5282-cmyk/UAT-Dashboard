import { sql } from 'drizzle-orm';
import { getDb } from '@/app/lib/db/client';
import { tickets } from '@/app/lib/db/schema';
import { AUTO_CLOSED_TEXT, AUTO_WAITING_TEXT, CLOSE_WARNING_TEXT } from '@/app/lib/ticketKinds';
import { wipeClosedTicketFiles } from '@/app/lib/services/ticketFilesService';

// Automatic Waiting on leader → warning → Closed – No response.
//
//   1. Ongoing, last chat message is staff's, and the first staff message
//      since the leader last spoke (or since the ticket was reopened) is 5+
//      minutes old → Waiting on leader (waiting_since = now).
//   2. waiting_since + 10 min, warning not sent yet → one system message the
//      leader can see (raises their unread badge) + close_warning_sent_at.
//   3. waiting_since + 30 min → Closed – No response.
//
// A leader reply returns the ticket to Ongoing and clears both timers (POST
// .../messages). More staff messages while waiting change nothing.
// Never touches Pending / Settled / Rejected / Closed – No response.
//
// Each step is ONE statement (UPDATE ... RETURNING feeding the log INSERT),
// re-checking its own condition under the row lock, so running it twice at
// once — the VPS cron and an on-fetch sweep — can't double-log anything.
// System rows need a sender_id (NOT NULL FK); they use the assignee, else
// the ticket's leader — the kind, not the sender, marks them as automatic.

const SWEEP_MIN_GAP_MS = 5_000;
let lastSweepAt = 0;
let running: Promise<SweepResult> | null = null;

export type SweepResult = { waiting: number; warned: number; closed: number };

export async function runTicketAutoStatus(): Promise<SweepResult> {
  const db = getDb();

  const waiting = await db.execute(sql`
    WITH chat AS (
      SELECT m.ticket_id,
        max(m.created_at) FILTER (WHERE m.sender_role = 'leader') AS last_leader,
        max(m.created_at) FILTER (WHERE m.sender_role = 'staff') AS last_staff
      FROM ticket_messages m
      JOIN tickets t ON t.id = m.ticket_id AND t.status = 'ongoing'
      WHERE m.sender_role <> 'system'
      GROUP BY m.ticket_id
    ),
    anchor AS (
      SELECT c.ticket_id, c.last_staff,
        greatest(
          coalesce(c.last_leader, '-infinity'::timestamptz),
          coalesce((SELECT max(r.created_at) FROM ticket_messages r WHERE r.ticket_id = c.ticket_id AND r.kind = 'reopened'), '-infinity'::timestamptz)
        ) AS since
      FROM chat c
      WHERE c.last_staff IS NOT NULL
    ),
    due AS (
      SELECT a.ticket_id FROM anchor a
      WHERE a.last_staff > a.since
        AND (SELECT min(s.created_at) FROM ticket_messages s
             WHERE s.ticket_id = a.ticket_id AND s.sender_role = 'staff' AND s.created_at > a.since) <= now() - interval '5 minutes'
    ),
    moved AS (
      UPDATE ${tickets} t
      SET status = 'waiting_on_leader', waiting_since = now(), close_warning_sent_at = NULL, updated_at = now()
      FROM due
      WHERE t.id = due.ticket_id AND t.status = 'ongoing'
      RETURNING t.id, coalesce(t.assigned_to, t.created_by) AS actor
    )
    INSERT INTO ticket_messages (ticket_id, sender_id, sender_role, kind, message)
    SELECT id, actor, 'system', 'auto_waiting', ${AUTO_WAITING_TEXT} FROM moved
    RETURNING ticket_id
  `);

  const warned = await db.execute(sql`
    WITH w AS (
      UPDATE ${tickets} t
      SET close_warning_sent_at = now()
      WHERE t.status = 'waiting_on_leader' AND t.close_warning_sent_at IS NULL
        AND t.waiting_since IS NOT NULL AND t.waiting_since <= now() - interval '10 minutes'
      RETURNING t.id, coalesce(t.assigned_to, t.created_by) AS actor
    )
    INSERT INTO ticket_messages (ticket_id, sender_id, sender_role, kind, message)
    SELECT id, actor, 'system', 'close_warning', ${CLOSE_WARNING_TEXT} FROM w
    RETURNING ticket_id
  `);

  const closed = await db.execute(sql`
    WITH c AS (
      UPDATE ${tickets} t
      SET status = 'closed_no_response',
        waiting_accum_seconds = t.waiting_accum_seconds + greatest(0, extract(epoch FROM now() - t.waiting_since))::int,
        waiting_since = NULL,
        reply_urgent_at = NULL,
        reply_urgent_by = NULL,
        updated_at = now()
      WHERE t.status = 'waiting_on_leader'
        AND t.waiting_since IS NOT NULL AND t.waiting_since <= now() - interval '30 minutes'
      RETURNING t.id, coalesce(t.assigned_to, t.created_by) AS actor
    )
    INSERT INTO ticket_messages (ticket_id, sender_id, sender_role, kind, message)
    SELECT id, actor, 'system', 'auto_closed', ${AUTO_CLOSED_TEXT} FROM c
    RETURNING ticket_id
  `);

  // Catch-all: wipe the 6+ shops template (account numbers + PINs) of any
  // ticket that is closed by now, whichever path closed it (migration 0059).
  await wipeClosedTicketFiles();

  return { waiting: waiting.rows.length, warned: warned.rows.length, closed: closed.rows.length };
}

// Called from the ticket list/detail GETs (pages poll every few seconds), so
// deadlines are applied within seconds even between cron ticks — and on
// localhost, which has no cron. Throttled per process; a failure never
// breaks the read that triggered it.
export async function sweepTicketAutoStatus(): Promise<void> {
  const now = Date.now();
  if (running || now - lastSweepAt < SWEEP_MIN_GAP_MS) {
    if (running) await running.catch(() => {});
    return;
  }
  lastSweepAt = now;
  running = runTicketAutoStatus();
  try {
    await running;
  } catch (err) {
    console.error('[ticketAutoStatus] sweep failed:', err instanceof Error ? err.message : err);
  } finally {
    running = null;
  }
}

// SET fragment for any status change that leaves Waiting on leader: banks
// the spell into waiting_accum_seconds (the queue's Overdue clock skips it)
// and clears both timers. Harmless on a ticket that isn't waiting.
export function leaveWaitingFields() {
  return {
    waitingAccumSeconds: sql`${tickets.waitingAccumSeconds} + coalesce(greatest(0, extract(epoch FROM now() - ${tickets.waitingSince}))::int, 0)`,
    waitingSince: null,
    closeWarningSentAt: null,
  };
}
