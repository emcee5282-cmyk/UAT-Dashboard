-- Agent app → Terms & conditions. Staff with tnc.manage write the text on
-- /admin/terms (Save draft / Publish); every agent-app account (leaders and
-- sub agents) must accept the ACTIVE version before the Balance tab loads.
-- tnc_versions: published rows have a version number and are never edited;
--   publishing inserts version max+1 as active and makes the old one inactive.
--   The one draft is a row with version NULL (not active), updated in place by
--   Save draft and removed by Publish.
--   Only one active row (partial unique index); version numbers are unique.
-- tnc_acceptances: one row per (account, version) once accepted — no row for
--   the active version = the Balance gate + NEW badge.
-- Additive and re-runnable. Apply with scripts/_apply-terms-conditions-migration.ts
-- (0038+ are not in drizzle-kit's tracker).
CREATE TABLE IF NOT EXISTS "tnc_versions" (
  "id" serial PRIMARY KEY,
  "version" integer,
  "content" text NOT NULL,
  "active" boolean NOT NULL DEFAULT false,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "created_by" integer NOT NULL REFERENCES "users"("id"),
  "published_at" timestamptz,
  CONSTRAINT "tnc_versions_published_ck" CHECK (("version" IS NULL) = ("published_at" IS NULL)),
  CONSTRAINT "tnc_versions_draft_inactive_ck" CHECK ("version" IS NOT NULL OR NOT "active")
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "tnc_versions_version_uq" ON "tnc_versions" ("version") WHERE "version" IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "tnc_versions_one_active_uq" ON "tnc_versions" ("active") WHERE "active";
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "tnc_versions_one_draft_uq" ON "tnc_versions" ((true)) WHERE "version" IS NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tnc_acceptances" (
  "user_id" integer NOT NULL REFERENCES "users"("id"),
  "version" integer NOT NULL,
  "accepted_at" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("user_id", "version")
);
--> statement-breakpoint
-- Bangla text + "What's new" note (EN + BN), written by the admin. content_bn
-- NULL = show the English text (never for rows published by the new code:
-- Publish requires both). summary / summary_bn = the "What's new" box shown at
-- the top for agents; required from version 2 on, optional for version 1.
ALTER TABLE "tnc_versions" ADD COLUMN IF NOT EXISTS "content_bn" text;
--> statement-breakpoint
ALTER TABLE "tnc_versions" ADD COLUMN IF NOT EXISTS "summary" text;
--> statement-breakpoint
ALTER TABLE "tnc_versions" ADD COLUMN IF NOT EXISTS "summary_bn" text;
