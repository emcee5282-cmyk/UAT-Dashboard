-- Online presence (chat header "Active now" / "Active 5m ago"), separate
-- from users.status (account Active/Deactivated) and from
-- sessions.last_active_at (idle-logout clock). Written by the client
-- heartbeat (POST /api/me/presence, every 60s while a tab is visible, plus a
-- final ping when it's hidden/closed), by sending a ticket message and by
-- opening a ticket. Null = never active since this shipped.
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "last_active_at" timestamp with time zone;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "users_leader_id_idx" ON "users" ("leader_id");
