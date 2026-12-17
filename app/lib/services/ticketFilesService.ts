// Ticket files (migration 0059) — today only the "Adding new account" 6+
// shops template. It holds ACCOUNT NUMBER + PIN, so its bytes are wiped as
// soon as the ticket is closed (settled / rejected / closed for no
// response): name, size and shop count stay so the ticket still shows a
// file existed. Called right after settle / reject, and by the auto-status
// sweep (every minute + on ticket reads) as the catch-all for any path.
//
// Shown and downloaded as "<Leader>_newshop_<Mon>_<DD>.<ext>" (e.g.
// Javed_newshop_Dec_03.xlsx) — leader name title-cased, upload date in
// Manila business time — whatever the leader's own file was called.
import { and, eq, sql } from 'drizzle-orm';
import { getDb } from '@/app/lib/db/client';
import { leaders, ticketFiles, tickets, users } from '@/app/lib/db/schema';
import { CLOSED_TICKET_STATUSES } from '@/app/lib/ticketKinds';
import { newShopFileName } from '@/app/lib/newAccountTemplate';

const closedList = sql.join(CLOSED_TICKET_STATUSES.map((s) => sql`${s}`), sql`, `);

export async function wipeClosedTicketFiles(ticketId?: number): Promise<number> {
  const res = await getDb().execute(sql`
    UPDATE ticket_files f SET data = NULL, deleted_at = now()
    FROM tickets t
    WHERE f.ticket_id = t.id AND f.data IS NOT NULL
      AND t.status::text IN (${closedList})
      ${ticketId != null ? sql`AND f.ticket_id = ${ticketId}` : sql``}
  `);
  return (res as { rowCount?: number }).rowCount ?? 0;
}

// The file row + the name it's shown/downloaded under.
async function fileRow(ticketId: number, withData: boolean) {
  const [f] = await getDb()
    .select({
      originalName: ticketFiles.fileName,
      mime: ticketFiles.mimeType,
      rows: ticketFiles.rowCount,
      sizeBytes: ticketFiles.sizeBytes,
      createdAt: ticketFiles.createdAt,
      deletedAt: ticketFiles.deletedAt,
      leaderName: leaders.name,
      ...(withData ? { data: ticketFiles.data } : {}),
    })
    .from(ticketFiles)
    .innerJoin(tickets, eq(tickets.id, ticketFiles.ticketId))
    .leftJoin(users, eq(users.id, tickets.createdBy))
    .leftJoin(leaders, eq(leaders.id, users.leaderId))
    .where(and(eq(ticketFiles.ticketId, ticketId), eq(ticketFiles.kind, 'new_accounts')))
    .limit(1);
  return f ? { ...f, name: newShopFileName(f.leaderName, f.createdAt, f.originalName) } : null;
}

export type TicketFileMeta = { name: string; rows: number; sizeBytes: number; deleted: boolean };

export async function getTicketFileMeta(ticketId: number): Promise<TicketFileMeta | null> {
  const f = await fileRow(ticketId, false);
  return f ? { name: f.name, rows: f.rows, sizeBytes: f.sizeBytes, deleted: !!f.deletedAt } : null;
}

// For the settlers-only download route.
export async function getTicketFileForDownload(ticketId: number) {
  const f = await fileRow(ticketId, true);
  return f ? { name: f.name, mime: f.mime, data: (f as { data?: Buffer | null }).data ?? null, deleted: !!f.deletedAt } : null;
}
