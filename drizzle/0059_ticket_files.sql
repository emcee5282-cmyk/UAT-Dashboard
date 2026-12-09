-- "Adding new account" 6+ shops template upload (agent app New ticket):
-- the leader's filled-in file, one per ticket. It holds ACCOUNT NUMBER and
-- PIN, so it is downloadable only by settlers of the ticket's type, and its
-- bytes are wiped (data → NULL, deleted_at set) as soon as the ticket is
-- settled / rejected / closed — name, size and shop count are kept so the
-- ticket still shows that a file existed.
-- Additive and re-runnable. Apply with scripts/_apply-ticket-files-migration.ts
-- (0038+ are not in drizzle-kit's tracker).
CREATE TABLE IF NOT EXISTS "ticket_files" (
  "id" serial PRIMARY KEY,
  "ticket_id" integer NOT NULL,
  "kind" text NOT NULL DEFAULT 'new_accounts',
  "file_name" text NOT NULL,
  "mime_type" text NOT NULL,
  "size_bytes" integer NOT NULL,
  "row_count" integer NOT NULL,
  "data" bytea,
  "uploaded_by" integer,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "deleted_at" timestamp with time zone
);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "ticket_files" ADD CONSTRAINT "ticket_files_ticket_id_tickets_id_fk"
    FOREIGN KEY ("ticket_id") REFERENCES "tickets"("id") ON DELETE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "ticket_files" ADD CONSTRAINT "ticket_files_uploaded_by_users_id_fk"
    FOREIGN KEY ("uploaded_by") REFERENCES "users"("id") ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "ticket_files_ticket_kind_uq" ON "ticket_files" ("ticket_id", "kind");
