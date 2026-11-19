DO $$ BEGIN
  CREATE TYPE "public"."commission_rate_level" AS ENUM('leader', 'group', 'shop');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  CREATE TYPE "public"."commission_rate_wallet" AS ENUM('BK', 'NG', 'RK', 'UP');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "commission_rates" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"line" "product" NOT NULL,
	"level" "commission_rate_level" NOT NULL,
	"target_key" text NOT NULL,
	"wallet" "commission_rate_wallet",
	"dp_rate" numeric(7, 4),
	"wd_rate" numeric(7, 4),
	"tl_rate" numeric(7, 4),
	"effective_from" date NOT NULL,
	"note" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "commission_rates_target_idx" ON "commission_rates" USING btree ("line","level","target_key","wallet","effective_from");
