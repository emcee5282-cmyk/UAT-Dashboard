-- Settlement Fee (Cashout + Send Money). Optional, per settlement row, kept
-- apart from amount. NULL = no fee (every row from before this column).
-- Settlement tab shows Amount and Fee separately; every balance figure
-- counts a settlement as amount + COALESCE(fee, 0). Additive + nullable, so
-- the live old code is unaffected.
ALTER TABLE "wallet_transactions" ADD COLUMN IF NOT EXISTS "fee" numeric(18, 2);
