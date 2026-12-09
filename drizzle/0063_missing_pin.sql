-- Agent app → Missing PIN. One row per user account (leader logins), made the
-- first time that account sets its PIN. pin_hash is argon2id (same hasher as
-- passwords); the plain PIN is never stored, logged or returned.
-- failed_tries / lock_count / locked_until are the server-side wrong-PIN
-- lock (Missing page only — the account stays logged in): 5 wrong → 3 min,
-- then every further wrong PIN locks again for 3 min longer (6, 9, 12 …).
-- A correct PIN resets all three. Admin reset (User Management) deletes the
-- row, so the next open asks to create a new PIN.
-- sessions.missing_unlocked_at: set on the CURRENT session by a correct PIN;
-- a new login is a new session row, so it asks again; logout/expiry ends it.
-- Additive and re-runnable. Apply with scripts/_apply-missing-pin-migration.ts
-- (0038+ are not in drizzle-kit's tracker).
CREATE TABLE IF NOT EXISTS "missing_pins" (
  "user_id" integer PRIMARY KEY REFERENCES "users"("id"),
  "pin_hash" text NOT NULL,
  "failed_tries" integer NOT NULL DEFAULT 0,
  "lock_count" integer NOT NULL DEFAULT 0,
  "locked_until" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN IF NOT EXISTS "missing_unlocked_at" timestamptz;
