// Settlement Fee (migration 0067). The Settlement tab shows Amount and Fee
// apart; every BALANCE figure (Company Balance, Agent Balance's Settlement
// column, Transfer Queue, Dashboard, Stagnant, Estimated Opening …) counts
// a settlement as ONE figure: amount + fee. Top Up rows never have a fee,
// and old rows have fee NULL, so for them this is just amount.
// Select it in place of walletTransactions.amount wherever amounts are
// summed into a balance.
import { sql } from 'drizzle-orm';
import * as schema from './schema';

export const txEffectiveAmount = sql<string>`(${schema.walletTransactions.amount} + COALESCE(${schema.walletTransactions.fee}, 0))`;
