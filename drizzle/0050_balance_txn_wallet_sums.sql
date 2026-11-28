CREATE TABLE IF NOT EXISTS "balance_txn_wallet_sums" (
	"id" serial PRIMARY KEY NOT NULL,
	"product" "product" NOT NULL,
	"kind" text NOT NULL,
	"business_date" date NOT NULL,
	"raw_account" text NOT NULL,
	"bank" text NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	"txn_count" integer NOT NULL,
	"file_name" text,
	"uploaded_by" text,
	"uploaded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "balance_txn_wallet_sums_kind_idx" ON "balance_txn_wallet_sums" USING btree ("product","kind");--> statement-breakpoint
ALTER TABLE "agent_wallets" ADD COLUMN IF NOT EXISTS "total_dp_count" integer;--> statement-breakpoint
ALTER TABLE "agent_wallets" ADD COLUMN IF NOT EXISTS "total_wd_count" integer;
