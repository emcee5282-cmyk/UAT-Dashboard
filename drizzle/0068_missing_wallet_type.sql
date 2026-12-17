-- Agent app → Missing: wallet the case is about (nagad / bkash / rocket /
-- upay). Required by the sender API from now on; NULL only on cases posted
-- before this column existed (shown as "−"). Additive + nullable, so the
-- live old code is unaffected.
ALTER TABLE "missing_cases" ADD COLUMN IF NOT EXISTS "wallet_type" text;
