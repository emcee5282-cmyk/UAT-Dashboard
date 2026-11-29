CREATE TABLE IF NOT EXISTS "account_min_dp" (
	"id" serial PRIMARY KEY NOT NULL,
	"product" "product" NOT NULL,
	"account_name" text NOT NULL,
	"min_dp" numeric(18, 2) NOT NULL,
	"file_name" text,
	"uploaded_by" text,
	"uploaded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "account_min_dp_product_account_uq" ON "account_min_dp" USING btree ("product","account_name");
