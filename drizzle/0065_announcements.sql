-- Agent app → bell notifications = staff announcements only (they replaced the
-- ticket-derived feed). Staff with announcements.send post a Title + Message
-- from the staff Tickets page; every leader account sees it. Delete is a soft
-- delete (deleted_at) so it disappears from leaders' bells but stays on record.
-- announcement_reads: one row per (announcement, user account) once that
-- account has opened it / marked all read — no row = unread (the badge).
-- Additive and re-runnable. Apply with scripts/_apply-announcements-migration.ts
-- (0038+ are not in drizzle-kit's tracker).
CREATE TABLE IF NOT EXISTS "announcements" (
  "id" serial PRIMARY KEY,
  "title" text NOT NULL,
  "body" text NOT NULL,
  "created_by" integer NOT NULL REFERENCES "users"("id"),
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "deleted_at" timestamptz,
  "deleted_by" integer REFERENCES "users"("id")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "announcements_live_idx" ON "announcements" ("id") WHERE "deleted_at" IS NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "announcement_reads" (
  "announcement_id" integer NOT NULL REFERENCES "announcements"("id"),
  "user_id" integer NOT NULL REFERENCES "users"("id"),
  "read_at" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("announcement_id", "user_id")
);
