ALTER TYPE "public"."ticket_status" ADD VALUE IF NOT EXISTS 'waiting_on_leader';
--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN IF NOT EXISTS "assigned_to" integer;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "tickets" ADD CONSTRAINT "tickets_assigned_to_users_id_fk" FOREIGN KEY ("assigned_to") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
UPDATE "tickets" t
SET "assigned_to" = a."sender_id"
FROM (
	SELECT DISTINCT ON ("ticket_id") "ticket_id", "sender_id"
	FROM "ticket_messages"
	WHERE "kind" = 'assigned'
	ORDER BY "ticket_id", "created_at" DESC, "id" DESC
) a
WHERE t."id" = a."ticket_id" AND t."assigned_to" IS NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tickets_status_assigned_to_idx" ON "tickets" USING btree ("status","assigned_to");
