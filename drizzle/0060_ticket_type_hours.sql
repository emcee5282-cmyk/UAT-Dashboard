-- Settings → Agent App → "Ticket open hours": one schedule per agent ticket
-- type (keyed by the type's code, e.g. 'shop_replacement' — the list itself
-- lives in app/lib/agentTicketTypes.ts). No row = default (every day,
-- 00:00–00:00 = open 24 hours, shown as "New" in Settings). Rows of a type
-- later removed from the list are kept (unused). Rules: app/lib/ticketHours.ts.
-- Additive and re-runnable. Apply with scripts/_apply-ticket-type-hours-migration.ts
-- (0038+ are not in drizzle-kit's tracker).
CREATE TABLE IF NOT EXISTS "ticket_type_hours" (
  "ticket_type" text PRIMARY KEY,
  "days" integer[] NOT NULL,
  "open_time" text NOT NULL,
  "close_time" text NOT NULL,
  "enabled" boolean NOT NULL DEFAULT true,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_by" integer
);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "ticket_type_hours" ADD CONSTRAINT "ticket_type_hours_updated_by_users_id_fk"
    FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
