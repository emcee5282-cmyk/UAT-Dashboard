-- Ticket chat: reply to a specific earlier message (Messenger-style quote).
-- Additive and re-runnable: one nullable column, no existing rows change.
-- Apply with scripts/_apply-ticket-reply-to-migration.ts (0038+ are not in
-- drizzle-kit's tracker).
ALTER TABLE "ticket_messages" ADD COLUMN IF NOT EXISTS "reply_to_id" integer;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "ticket_messages" ADD CONSTRAINT "ticket_messages_reply_to_id_ticket_messages_id_fk"
    FOREIGN KEY ("reply_to_id") REFERENCES "ticket_messages"("id") ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
