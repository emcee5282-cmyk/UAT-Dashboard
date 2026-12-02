-- Ticket detail redesign: image attachments table, per-user read receipts,
-- internal notes, auto Waiting on leader / auto-close. Additive only — no
-- existing column is changed or dropped.

-- 0) New final status + the auto-status timers on tickets.
--    waiting_since: when the ticket last entered Waiting on leader (NULL
--    otherwise). close_warning_sent_at: the 10-minute "will auto-close"
--    warning, sent once per waiting spell. waiting_accum_seconds: time spent
--    in finished waiting spells — the queue's Overdue clock subtracts it
--    (plus any current spell) from the ticket's age.
ALTER TYPE "public"."ticket_status" ADD VALUE IF NOT EXISTS 'closed_no_response';
--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN IF NOT EXISTS "waiting_since" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN IF NOT EXISTS "close_warning_sent_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN IF NOT EXISTS "waiting_accum_seconds" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
-- Tickets already in Waiting on leader (set manually before this change)
-- start their timer from when they entered it.
UPDATE "tickets" t SET "waiting_since" = coalesce(
  (SELECT max(m."created_at") FROM "ticket_messages" m WHERE m."ticket_id" = t."id" AND m."kind" = 'waiting_on_leader'),
  t."updated_at")
WHERE t."status" = 'waiting_on_leader' AND t."waiting_since" IS NULL;
--> statement-breakpoint
-- The auto-status sweep's lookups (Ongoing candidates / waiting timers).
CREATE INDEX IF NOT EXISTS "tickets_status_waiting_since_idx" ON "tickets" ("status", "waiting_since");
--> statement-breakpoint

-- 1) Images uploaded before the message is sent. Bytes live here (no object
--    storage in this project); served by GET /api/tickets/attachments/:id.
--    message_id stays NULL until the message using it is sent.
CREATE TABLE IF NOT EXISTS "ticket_attachments" (
  "id" serial PRIMARY KEY,
  "ticket_id" integer NOT NULL,
  "uploaded_by" integer NOT NULL,
  "message_id" integer,
  "mime_type" text NOT NULL,
  "file_name" text,
  "size_bytes" integer NOT NULL,
  "data" bytea NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "ticket_attachments" ADD CONSTRAINT "ticket_attachments_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "tickets"("id");
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "ticket_attachments" ADD CONSTRAINT "ticket_attachments_uploaded_by_users_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "users"("id");
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "ticket_attachments" ADD CONSTRAINT "ticket_attachments_message_id_ticket_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "ticket_messages"("id");
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ticket_attachments_ticket_id_idx" ON "ticket_attachments" ("ticket_id");
--> statement-breakpoint
-- Message -> attachment link. Old messages keep their inline base64
-- (attachment_data) and still render; new ones use this instead.
ALTER TABLE "ticket_messages" ADD COLUMN IF NOT EXISTS "attachment_id" integer;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "ticket_messages" ADD CONSTRAINT "ticket_messages_attachment_id_ticket_attachments_id_fk" FOREIGN KEY ("attachment_id") REFERENCES "ticket_attachments"("id");
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint

-- 2) Per-person read receipts, one row per (ticket, user). A message counts
--    as delivered/seen for that person when the timestamp is >= the
--    message's created_at. delivered_at = their page fetched a thread that
--    had a message newer than the stored value; seen_at = they clicked into
--    the chat with the tab visible (POST .../view). side = which side of the
--    conversation the reader is on; ticks / "Seen by" on staff messages
--    count 'leader' rows only. tickets.last_viewed_at / staff_last_viewed_at
--    are unchanged (the queue's unread logic keeps using them).
CREATE TABLE IF NOT EXISTS "ticket_reads" (
  "ticket_id" integer NOT NULL,
  "user_id" integer NOT NULL,
  "side" text NOT NULL,
  "delivered_at" timestamp with time zone,
  "seen_at" timestamp with time zone,
  CONSTRAINT "ticket_reads_ticket_id_user_id_pk" PRIMARY KEY ("ticket_id", "user_id")
);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "ticket_reads" ADD CONSTRAINT "ticket_reads_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "tickets"("id");
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "ticket_reads" ADD CONSTRAINT "ticket_reads_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE cascade;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
-- Seed from today's single pointer so existing threads don't all drop back
-- to "Delivered": the ticket's leader gets last_viewed_at.
INSERT INTO "ticket_reads" ("ticket_id", "user_id", "side", "delivered_at", "seen_at")
SELECT t."id", t."created_by", 'leader', t."last_viewed_at", t."last_viewed_at"
FROM "tickets" t
WHERE t."last_viewed_at" IS NOT NULL
ON CONFLICT ("ticket_id", "user_id") DO NOTHING;
--> statement-breakpoint

-- 3) Internal notes — staff only, never returned to leaders. Edit is
--    author-only (enforced in the API); no delete.
CREATE TABLE IF NOT EXISTS "ticket_notes" (
  "id" serial PRIMARY KEY,
  "ticket_id" integer NOT NULL,
  "author_id" integer NOT NULL,
  "body" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "edited_at" timestamp with time zone
);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "ticket_notes" ADD CONSTRAINT "ticket_notes_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "tickets"("id");
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "ticket_notes" ADD CONSTRAINT "ticket_notes_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "users"("id");
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ticket_notes_ticket_id_idx" ON "ticket_notes" ("ticket_id");
