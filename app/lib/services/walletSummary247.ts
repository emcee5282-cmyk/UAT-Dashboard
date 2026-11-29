// Dashboard Wallet Summary — "24/7 shops only" toggle (Cashout + Send Money).
//
// A shop's group lives per WALLET (agent_wallets.group_code, the Balance
// Limit "Group" cell, e.g. "SH- 24/7 DP+WD" / "SH- Day Solo WD Only"), and one
// shop often has wallets in different groups — so the filter works per
// wallet, never per whole shop:
//   - Total DP / Total WD / Actual Bal.: only wallets whose own group is 24/7.
//   - Top Up / Settlement: a shop's transactions for wallet type T count when
//     that shop has a 24/7 wallet of type T (transactions carry the shop +
//     wallet type, not the account).
//   - Opening: the Balance tab's own Opening for that same shop + wallet type
//     (getAgentBalancesForBalancePage — Estimated override included). A shop
//     whose Opening isn't split per wallet has one shop-level figure; it goes
//     to the shop's main 24/7 wallet type (most 24/7 wallets, then BKASH >
//     NAGAD > ROCKET > UPAY).
//   - Running Bal. = Opening + DP − WD + Top Up − Settlement, same as normal.
// "24/7 group" = any group whose name contains "24/7" (per instruction:
// DP+WD, WD Only, DP Only, Top up only, Discrepancy / Clear Balance, Solo,
// Bundle, named ones like "NAGAD LUFFY- 24/7 DP+WD", and any added later).
import { eq } from 'drizzle-orm';
import { getDb } from '../db/client';
import * as schema from '../db/schema';
import { isLockedStatus } from '../balanceEngine';
import { extractOpeningWalletTypeSuffix } from '../realShopName';
import { OPENING_SUFFIX_TO_WALLET_TYPE } from '../shopDisplayName';
import { getAgentBalancesForBalancePage, type Product } from './balanceService';

export function is247Group(groupCode: string | null | undefined): boolean {
  return /24\s*\/\s*7/.test(groupCode ?? '');
}

export type WalletTotals247 = { dp: number; wd: number; actual: number; topUp: number; settlement: number; opening: number };

type TxnLike = { agentCode: string; wallet: string | null; amount: number; transactionType: string; occurredOn: string };

const TYPE_ORDER = ['BKASH', 'NAGAD', 'ROCKET', 'UPAY'];

// Keyed by UPPERCASE wallet type ('BKASH'/'NAGAD'/'ROCKET'/'UPAY'/...).
export async function computeWalletTotals247(
  product: Product,
  transactions: TxnLike[],
  includeTxn: (txn: TxnLike) => boolean
): Promise<Map<string, WalletTotals247>> {
  const db = getDb();
  const [walletRows, balanceRows] = await Promise.all([
    db
      .select({
        agentCode: schema.agents.agentCode,
        walletTypeCode: schema.walletTypes.code,
        groupCode: schema.agentWallets.groupCode,
        totalDp: schema.agentWallets.totalDp,
        totalWd: schema.agentWallets.totalWd,
        balance: schema.agentWallets.balance,
        isLoggedIn: schema.agentWallets.isLoggedIn,
        accountStatus: schema.agentWallets.accountStatus,
      })
      .from(schema.agentWallets)
      .innerJoin(schema.agents, eq(schema.agentWallets.agentId, schema.agents.id))
      .leftJoin(schema.walletTypes, eq(schema.agentWallets.walletTypeId, schema.walletTypes.id))
      .where(eq(schema.agents.product, product)),
    getAgentBalancesForBalancePage(product),
  ]);

  const totals = new Map<string, WalletTotals247>();
  const bucket = (type: string) => {
    let t = totals.get(type);
    if (!t) { t = { dp: 0, wd: 0, actual: 0, topUp: 0, settlement: 0, opening: 0 }; totals.set(type, t); }
    return t;
  };

  // shop:TYPE pairs that have at least one 24/7 wallet, and per shop how
  // many 24/7 wallets each type has (picks the shop-level Opening's type).
  const units = new Set<string>();
  const typeCountsByShop = new Map<string, Map<string, number>>();
  for (const w of walletRows) {
    if (!w.walletTypeCode || !is247Group(w.groupCode)) continue;
    const type = w.walletTypeCode.toUpperCase();
    units.add(`${w.agentCode}:${type}`);
    const counts = typeCountsByShop.get(w.agentCode) ?? new Map<string, number>();
    counts.set(type, (counts.get(type) ?? 0) + 1);
    typeCountsByShop.set(w.agentCode, counts);
    const t = bucket(type);
    t.dp += Number(w.totalDp ?? 0);
    t.wd += Number(w.totalWd ?? 0);
    if (w.isLoggedIn && !isLockedStatus(w.accountStatus)) t.actual += Number(w.balance ?? 0);
  }

  for (const txn of transactions) {
    if (!txn.amount || !txn.wallet || !includeTxn(txn)) continue;
    const type = txn.wallet.trim().toUpperCase();
    if (!units.has(`${txn.agentCode}:${type}`)) continue;
    const t = bucket(type);
    if (txn.transactionType === 'topup') t.topUp += txn.amount; else t.settlement += txn.amount;
  }

  for (const row of balanceRows) {
    if (!row.openingBalance) continue;
    const suffix = row.displayName !== row.agentCode ? extractOpeningWalletTypeSuffix(row.displayName) : null;
    let type = suffix ? OPENING_SUFFIX_TO_WALLET_TYPE[suffix] ?? null : null;
    if (type) {
      if (!units.has(`${row.agentCode}:${type}`)) continue;
    } else {
      const counts = typeCountsByShop.get(row.agentCode);
      if (!counts) continue;
      type = Array.from(counts.entries()).sort((a, b) => b[1] - a[1] || rank(a[0]) - rank(b[0]))[0][0];
    }
    bucket(type).opening += row.openingBalance;
  }

  return totals;
}

function rank(type: string): number {
  const i = TYPE_ORDER.indexOf(type);
  return i === -1 ? TYPE_ORDER.length : i;
}
