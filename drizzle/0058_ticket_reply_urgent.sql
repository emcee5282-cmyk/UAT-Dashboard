-- Staff-set "Urgent": the team needs the LEADER to reply quickly. Shown on
-- the leader's side (agent app). Separate from tickets.priority, which is
-- the leader-chosen urgency for staff. Cleared for good when the ticket is
-- settled / rejected / closed for no response (a reopen comes back without it).
-- Additive and re-runnable: two nullable columns, no existing rows change.
-- Apply with scripts/_apply-ticket-reply-urgent-migration.ts (0038+ are not
-- in drizzle-kit's tracker).
ALTER TABLE "tickets" ADD COLUMN IF NOT EXISTS "reply_urgent_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN IF NOT EXISTS "reply_urgent_by" integer;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "tickets" ADD CONSTRAINT "tickets_reply_urgent_by_users_id_fk"
    FOREIGN KEY ("reply_urgent_by") REFERENCES "users"("id") ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
