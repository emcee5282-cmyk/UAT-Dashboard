-- Ticket chat performance: cursor pagination index + image thumbnails.
-- Additive only.

-- id-cursor pages per ticket (latest N / before_id / after_id) — an index
-- scan on (ticket_id, id) instead of sorting the whole thread.
CREATE INDEX IF NOT EXISTS "ticket_messages_ticket_id_id_idx" ON "ticket_messages" ("ticket_id", "id");
--> statement-breakpoint
-- Thumbnail made in the browser at upload time (no native image library on
-- the VPS), plus the original's pixel size so the chat can reserve the
-- image's box before it loads (no layout shift). All nullable: older
-- uploads fall back to the full image in a fixed box.
ALTER TABLE "ticket_attachments" ADD COLUMN IF NOT EXISTS "thumb_data" bytea;
--> statement-breakpoint
ALTER TABLE "ticket_attachments" ADD COLUMN IF NOT EXISTS "thumb_mime_type" text;
--> statement-breakpoint
ALTER TABLE "ticket_attachments" ADD COLUMN IF NOT EXISTS "width" integer;
--> statement-breakpoint
ALTER TABLE "ticket_attachments" ADD COLUMN IF NOT EXISTS "height" integer;
