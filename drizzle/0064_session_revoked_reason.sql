-- Why a session ended, for the login page's short "Logged out: <why>" line
-- (app/lib/auth/logoutReason.ts): idle | limit | logout | password |
-- admin_reset | deactivated | ip | other_device. NULL = still live, or ended before 0064
-- (those keep the generic "Session expired" message).
-- Additive, nullable, no default: the live old code is unaffected, so it's
-- safe to apply before the deploy. Re-runnable. Apply with
-- scripts/_apply-session-revoked-reason-migration.ts (0038+ are not in
-- drizzle-kit's tracker).
ALTER TABLE "sessions" ADD COLUMN IF NOT EXISTS "revoked_reason" text;
