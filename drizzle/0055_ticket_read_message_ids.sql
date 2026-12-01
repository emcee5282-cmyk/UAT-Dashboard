-- Ticket chat read state by message id (replaces timestamp comparisons).
-- Additive only; every statement is safe to re-run.
--
-- ticket_reads (per person): how far this person's client has received
-- (delivered, acked after it rendered) and read (newest message visible on
-- screen). Both only ever move forward.
ALTER TABLE "ticket_reads" ADD COLUMN IF NOT EXISTS "last_delivered_message_id" integer;
--> statement-breakpoint
ALTER TABLE "ticket_reads" ADD COLUMN IF NOT EXISTS "last_read_message_id" integer;
--> statement-breakpoint
ALTER TABLE "ticket_reads" ADD COLUMN IF NOT EXISTS "updated_at" timestamp with time zone DEFAULT now();
--> statement-breakpoint
-- Team pointer (staff queue's unread dot is per team): the newest message
-- id any settling staff member had on screen when they opened the ticket,
-- plus who/when for the queue's "Seen by <name>".
ALTER TABLE "tickets" ADD COLUMN IF NOT EXISTS "staff_read_message_id" integer;
--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN IF NOT EXISTS "staff_read_by" integer REFERENCES "users"("id") ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN IF NOT EXISTS "staff_read_at" timestamp with time zone;
--> statement-breakpoint
-- Backfill: leaders who viewed before ticket_reads existed get a row.
INSERT INTO "ticket_reads" ("ticket_id", "user_id", "side", "delivered_at", "seen_at")
SELECT "id", "created_by", 'leader', "last_viewed_at", "last_viewed_at" FROM "tickets" WHERE "last_viewed_at" IS NOT NULL
ON CONFLICT ("ticket_id", "user_id") DO NOTHING;
--> statement-breakpoint
-- Old timestamps → the newest message id at that moment, so nothing that
-- was already read turns unread.
UPDATE "ticket_reads" r SET "last_read_message_id" = (
  SELECT max(m."id") FROM "ticket_messages" m WHERE m."ticket_id" = r."ticket_id" AND m."created_at" <= r."seen_at"
) WHERE r."last_read_message_id" IS NULL AND r."seen_at" IS NOT NULL;
--> statement-breakpoint
UPDATE "ticket_reads" r SET "last_delivered_message_id" = GREATEST(
  (SELECT max(m."id") FROM "ticket_messages" m WHERE m."ticket_id" = r."ticket_id" AND m."created_at" <= COALESCE(r."delivered_at", r."seen_at")),
  r."last_read_message_id"
) WHERE r."last_delivered_message_id" IS NULL AND (r."delivered_at" IS NOT NULL OR r."seen_at" IS NOT NULL);
--> statement-breakpoint
UPDATE "tickets" t SET
  "staff_read_message_id" = (SELECT max(m."id") FROM "ticket_messages" m WHERE m."ticket_id" = t."id" AND m."created_at" <= t."staff_last_viewed_at"),
  "staff_read_at" = t."staff_last_viewed_at"
WHERE t."staff_read_message_id" IS NULL AND t."staff_last_viewed_at" IS NOT NULL;
