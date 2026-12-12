-- Agent app → Missing: a Reference is unique PER TYPE, so the same reference
-- can arrive once as 'missing' and once as 'video'. The same reference + same
-- type again is still a duplicate (timer not restarted).
-- NOT safe to apply ahead of the code: the old sender route's
-- ON CONFLICT (reference) needs the old index — apply right before the deploy.
CREATE UNIQUE INDEX IF NOT EXISTS "missing_cases_reference_kind_uq" ON "missing_cases" ("reference", "kind");
--> statement-breakpoint
DROP INDEX IF EXISTS "missing_cases_reference_uq";
