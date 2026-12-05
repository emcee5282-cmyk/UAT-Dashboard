-- Per-session idle timeout. NULL = the site default (2 hours, see
-- SESSION_IDLE_MS in app/lib/auth/session.ts). Logins from the "Notes"
-- Android app (User-Agent contains NotesApp/<version>) get 10 minutes idle
-- and a 1-hour hard limit (expires_at), set by the login route.
-- Additive and re-runnable. Apply with scripts/_apply-session-idle-ms-migration.ts
-- (0038+ are not in drizzle-kit's tracker).
ALTER TABLE "sessions" ADD COLUMN IF NOT EXISTS "idle_ms" integer;
