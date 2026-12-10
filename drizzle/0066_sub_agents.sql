-- Sub agents (Users & Roles → role "Agent"). A sub agent is a login under a
-- parent leader (users.leader_id = that leaders row, as for Leader accounts)
-- that may only see the shops of the families listed here. NULL / empty =
-- not a sub agent. Family = shop group from app/lib/shopFamily.ts.
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "agent_families" text[];
--> statement-breakpoint
-- The Agent role: agent app only (tickets.raise). Locked: its permissions
-- are pinned in code (effectivePermissions) and can't be edited or deleted.
INSERT INTO "roles" ("key", "name", "description", "locked", "hidden")
VALUES ('agent', 'Agent', 'Sub agent: agent app only, limited to chosen families of one leader. Locked.', true, false)
ON CONFLICT ("key") DO NOTHING;
--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission")
SELECT "id", 'tickets.raise' FROM "roles" WHERE "key" = 'agent'
ON CONFLICT DO NOTHING;
