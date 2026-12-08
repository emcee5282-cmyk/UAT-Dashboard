-- Agent app → Missing (missing deposits). One row per case POSTed by the
-- sender system to /api/integrations/missing-cases (Leader, Shop Name,
-- Reference, Amount, Link, Method, Type). created_at = the moment it was
-- posted = start of the leader's 2-hour answer window. Reference is unique:
-- a repeat post is ignored (timer not restarted). Only the slip LINK is
-- stored — the image/video itself is never downloaded or saved by us.
-- Answer columns stay NULL until the leader answers (Received / Not Received).
-- Additive and re-runnable. Apply with scripts/_apply-missing-cases-migration.ts
-- (0038+ are not in drizzle-kit's tracker).
CREATE TABLE IF NOT EXISTS "missing_cases" (
  "id" serial PRIMARY KEY,
  "leader_id" integer NOT NULL REFERENCES "leaders"("id"),
  "shop_name" text NOT NULL,
  "reference" text NOT NULL,
  "amount" numeric(14, 2) NOT NULL,
  "method" text NOT NULL CHECK ("method" IN ('cashout', 'sendmoney')),
  "kind" text NOT NULL CHECK ("kind" IN ('missing', 'video')),
  "proof_url" text NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "answer_status" text CHECK ("answer_status" IN ('received', 'not_received')),
  "answer_reason" text,
  "correct_reference" text,
  "remark" text,
  "answered_at" timestamptz,
  "answered_by" integer REFERENCES "users"("id")
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "missing_cases_reference_uq" ON "missing_cases" ("reference");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "missing_cases_leader_id_idx" ON "missing_cases" ("leader_id", "id");
