-- Agent app → Missing: countdown length per case type + wallet maintenance
-- that pauses the countdown (Settings → Agent App → Missing).
-- Additive only (nullable / defaulted columns, new tables), so the live old
-- code is unaffected and it is safe to apply ahead of the deploy.
--
-- Per case:
--   window_ms    countdown length the case started with (NULL = old 2 h case)
--   paused_ms    time already spent paused by wallet maintenance
--   paused_since set while its wallet is under maintenance (timer frozen)
-- Deadline = created_at + coalesce(window_ms, 2 h) + paused_ms (never while paused).
ALTER TABLE "missing_cases" ADD COLUMN IF NOT EXISTS "window_ms" integer;
--> statement-breakpoint
ALTER TABLE "missing_cases" ADD COLUMN IF NOT EXISTS "paused_ms" bigint DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "missing_cases" ADD COLUMN IF NOT EXISTS "paused_since" timestamp with time zone;
--> statement-breakpoint
-- Countdown per case type ('missing' | 'video'); no row = 2 hours.
CREATE TABLE IF NOT EXISTS "missing_window_settings" (
  "kind" text PRIMARY KEY NOT NULL,
  "window_minutes" integer NOT NULL,
  "updated_by" integer REFERENCES "users"("id"),
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
-- Wallet maintenance per wallet type. Under maintenance = manual_on, or now
-- inside [sched_start, sched_end). active_since / synced_at are the state the
-- server last applied to the cases (app/lib/services/missingTimerService.ts).
CREATE TABLE IF NOT EXISTS "missing_wallet_maintenance" (
  "wallet_type" text PRIMARY KEY NOT NULL,
  "manual_on" boolean DEFAULT false NOT NULL,
  "sched_start" timestamp with time zone,
  "sched_end" timestamp with time zone,
  "active_since" timestamp with time zone,
  "synced_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_by" integer REFERENCES "users"("id"),
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
