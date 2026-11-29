// Balance page Total DP / Total WD from the raw transaction exports (Send
// Money, 2026-11-28). Same files and same browser-side summing as the
// Estimated Balance upload (app/lib/estimateTransactions.ts — Deposit export
// = DP, shop wallet in "To Account"; Payout export = WD, "From Account";
// Successful rows only), but:
//   - the day counted is the CURRENT business day (not D-1);
//   - the result goes onto agent_wallets.total_dp / total_wd (+ counts),
//     which every Balance-tab reader already uses — the Balance Limit file's
//     own Total DP/WD columns are no longer used for Send Money.
// Only the latest upload of each kind is kept (balance_txn_wallet_sums). A
// new DP upload replaces every wallet's DP (a wallet missing from it = 0),
// WD likewise. Nothing resets on its own: values stay until the next upload.
import { eq, and, sql } from 'drizzle-orm';
import { getDb } from '../db/client';
import * as schema from '../db/schema';
import { type EstimateKind } from '../estimateTransactions';
import { formatUploadTimestamp } from '../estimatedOpening';
import { resolveOldAccount } from '../balanceLimitParser';
import { extractRealShopName, extractSendMoneyShopName, extractOpeningWalletTypeSuffix } from '../realShopName';
import { OPENING_SUFFIX_TO_WALLET_TYPE } from '../shopDisplayName';
import { toDateOnlyString, isWalletSum } from './estimatedOpeningService';
import { invalidateBalanceCache } from './balanceService';

export type Product = 'cashout' | 'sendmoney';
type Tx = Parameters<Parameters<ReturnType<typeof getDb>['transaction']>[0]>[0];

export type BalanceTxnLastImport = { fileName: string; shopCount: number; importedAt: string; importedBy: string };

export type BalanceTxnUploadResult = {
  kind: EstimateKind;
  businessDate: string;
  uploadedAt: string;
  shopCount: number;
  txnCount: number;
  walletCount: number;
  unattachedCount: number;
  // false = the other side (WD for a DP upload, DP for a WD upload) was
  // cleared because its last upload was over STALE_OTHER_SIDE_MS ago.
  otherSideUploaded: boolean;
};

// DP and WD are meant to be uploaded together. An upload keeps the other
// side only if that side was uploaded within this window; otherwise the
// other side's stored sums and wallet totals are cleared to 0.
const STALE_OTHER_SIDE_MS = 20 * 60 * 1000;

const COLUMNS: Record<EstimateKind, { amount: string; count: string }> = {
  dp: { amount: 'total_dp', count: 'total_dp_count' },
  wd: { amount: 'total_wd', count: 'total_wd_count' },
};

function extractorFor(product: Product): (raw: string) => string {
  return product === 'sendmoney' ? extractSendMoneyShopName : extractRealShopName;
}

// "BKASHC" (Send Money's Bank text) / "-BK" account suffix -> 'BKASH'.
function walletTypeOf(rawAccount: string, bank: string): string | null {
  const suffix = extractOpeningWalletTypeSuffix(rawAccount);
  if (suffix && OPENING_SUFFIX_TO_WALLET_TYPE[suffix]) return OPENING_SUFFIX_TO_WALLET_TYPE[suffix];
  const fromBank = bank.trim().toUpperCase().replace(/C$/, '');
  return fromBank || null;
}

// Every shop of the product, for the upload preview's "can't be added"
// check (estimateTransactions.ts's unaddableReason). null = any wallet of
// the shop counts — the server attaches by exact Account first, then by
// shop + wallet type, then to any of the shop's wallets.
export async function getBalanceTxnShops(product: Product): Promise<Record<string, null>> {
  const db = getDb();
  const rows = await db.select({ agentCode: schema.agents.agentCode }).from(schema.agents).where(eq(schema.agents.product, product));
  const shops: Record<string, null> = {};
  for (const r of rows) shops[r.agentCode] = null;
  return shops;
}

export async function getBalanceTxnLastImports(product: Product): Promise<Record<EstimateKind, BalanceTxnLastImport | null>> {
  const db = getDb();
  const rows = await db
    .select({
      kind: schema.balanceTxnWalletSums.kind,
      fileName: sql<string | null>`max(${schema.balanceTxnWalletSums.fileName})`,
      uploadedBy: sql<string | null>`max(${schema.balanceTxnWalletSums.uploadedBy})`,
      uploadedAt: sql<string>`max(${schema.balanceTxnWalletSums.uploadedAt})`,
      accounts: sql<string[]>`array_agg(${schema.balanceTxnWalletSums.rawAccount})`,
    })
    .from(schema.balanceTxnWalletSums)
    .where(eq(schema.balanceTxnWalletSums.product, product))
    .groupBy(schema.balanceTxnWalletSums.kind);
  const extract = extractorFor(product);
  const result: Record<EstimateKind, BalanceTxnLastImport | null> = { dp: null, wd: null };
  for (const r of rows) {
    if (r.kind !== 'dp' && r.kind !== 'wd') continue;
    const shops = new Set(r.accounts.map((a) => extract(a)).filter((s) => s && s !== 'MANUAL'));
    result[r.kind] = {
      fileName: r.fileName ?? '',
      shopCount: shops.size,
      importedAt: formatUploadTimestamp(new Date(r.uploadedAt)),
      importedBy: r.uploadedBy ?? 'Operations Admin',
    };
  }
  return result;
}

// Writes the stored sums of `kind` onto agent_wallets: every wallet of the
// product is set to 0 first, then each stored Account's amount/count is
// added to its wallet. When no upload of `kind` exists yet, nothing is
// touched (returns null) so the caller can keep the previous values.
export async function applyBalanceTxnTotals(tx: Tx, product: Product, kind: EstimateKind): Promise<{ walletCount: number; unattachedCount: number; shopCount: number } | null> {
  const sums = await tx
    .select({ rawAccount: schema.balanceTxnWalletSums.rawAccount, bank: schema.balanceTxnWalletSums.bank, amount: schema.balanceTxnWalletSums.amount, txnCount: schema.balanceTxnWalletSums.txnCount })
    .from(schema.balanceTxnWalletSums)
    .where(and(eq(schema.balanceTxnWalletSums.product, product), eq(schema.balanceTxnWalletSums.kind, kind)));
  if (sums.length === 0) return null;

  const wallets = await tx
    .select({ id: schema.agentWallets.id, rawAccount: schema.agentWallets.rawAccount, agentCode: schema.agents.agentCode, walletType: schema.walletTypes.code })
    .from(schema.agentWallets)
    .innerJoin(schema.agents, eq(schema.agentWallets.agentId, schema.agents.id))
    .leftJoin(schema.walletTypes, eq(schema.agentWallets.walletTypeId, schema.walletTypes.id))
    .where(eq(schema.agents.product, product))
    .orderBy(schema.agentWallets.id);

  const byAccount = new Map<string, number>();
  const byShopType = new Map<string, number>();
  const byShop = new Map<string, number>();
  for (const w of wallets) {
    const shop = w.agentCode.toLowerCase();
    if (w.rawAccount && !byAccount.has(w.rawAccount.trim())) byAccount.set(w.rawAccount.trim(), w.id);
    if (w.walletType && !byShopType.has(`${shop}\u0000${w.walletType}`)) byShopType.set(`${shop}\u0000${w.walletType}`, w.id);
    if (!byShop.has(shop)) byShop.set(shop, w.id);
  }

  const extract = extractorFor(product);
  const totals = new Map<number, { amount: number; count: number }>();
  const shops = new Set<string>();
  let unattachedCount = 0;
  for (const s of sums) {
    let walletId = byAccount.get(s.rawAccount.trim());
    if (walletId === undefined) {
      let shopCode = extract(s.rawAccount);
      let account = s.rawAccount;
      if (shopCode === 'OLD') {
        const real = resolveOldAccount(s.rawAccount, extract);
        shopCode = real?.shopCode ?? '';
        account = real?.account ?? account;
      }
      if (shopCode && shopCode !== 'MANUAL') {
        const shop = shopCode.toLowerCase();
        const type = walletTypeOf(account, s.bank);
        walletId = (type ? byShopType.get(`${shop}\u0000${type}`) : undefined) ?? byShop.get(shop);
      }
    }
    if (walletId === undefined) { unattachedCount++; continue; }
    const t = totals.get(walletId) ?? { amount: 0, count: 0 };
    t.amount += Number(s.amount);
    t.count += s.txnCount;
    totals.set(walletId, t);
  }
  for (const w of wallets) if (totals.has(w.id)) shops.add(w.agentCode.toLowerCase());

  const { amount: amountCol, count: countCol } = COLUMNS[kind];
  await tx.execute(sql`
    UPDATE agent_wallets SET ${sql.raw(amountCol)} = 0, ${sql.raw(countCol)} = 0
    WHERE agent_id IN (SELECT id FROM agents WHERE product = ${product})
  `);
  const entries = Array.from(totals.entries());
  for (let i = 0; i < entries.length; i += 500) {
    const values = sql.join(
      entries.slice(i, i + 500).map(([id, t]) => sql`(${id}::integer, ${(Math.round(t.amount * 100) / 100).toFixed(2)}::numeric, ${t.count}::integer)`),
      sql`, `
    );
    await tx.execute(sql`
      UPDATE agent_wallets AS aw SET ${sql.raw(amountCol)} = v.amount, ${sql.raw(countCol)} = v.cnt
      FROM (VALUES ${values}) AS v(id, amount, cnt)
      WHERE aw.id = v.id
    `);
  }
  return { walletCount: entries.length, unattachedCount, shopCount: shops.size };
}

// Body from the browser: one export's per-wallet, per-day sums. Every
// Successful row counts regardless of date; a file with none is rejected.
export async function importBalanceTxnUpload(
  product: Product,
  kind: unknown,
  wallets: unknown,
  fileName: string,
  uploadedBy: string
): Promise<BalanceTxnUploadResult> {
  if (kind !== 'dp' && kind !== 'wd') throw new Error('Choose whether this file is Deposit (DP) or Withdrawal (WD).');
  if (!Array.isArray(wallets) || !wallets.every(isWalletSum)) throw new Error('Invalid upload data.');

  const uploadedAtDate = new Date();
  const businessDate = toDateOnlyString(uploadedAtDate);
  // No date filter: every Successful transaction in the file counts, so an
  // upload after the 2 AM rollover still takes yesterday's export. Each row
  // keeps its own Updated Time day in business_date for reference.
  const dayWallets = wallets;
  if (dayWallets.length === 0) throw new Error('No Successful transactions in this file — nothing to import.');

  // Wrong-product guard, same as the Estimated upload: Cashout wallets read
  // "...-M1AG-..." and Send Money's "...-M1PS3-...".
  const otherProductPattern = product === 'cashout' ? /[A-Z0-9]PS\d*-/i : /[A-Z0-9]AG\d*-/i;
  if (dayWallets.filter((w) => otherProductPattern.test(w.account)).length > dayWallets.length / 2) {
    throw new Error(`Upload rejected: this looks like a ${product === 'cashout' ? 'Send Money' : 'Cashout'} file.`);
  }

  const db = getDb();
  const applied = await db.transaction(async (tx) => {
    await tx.delete(schema.balanceTxnWalletSums).where(and(eq(schema.balanceTxnWalletSums.product, product), eq(schema.balanceTxnWalletSums.kind, kind)));
    const rows = dayWallets.map((w) => ({
      product, kind, businessDate: w.date, rawAccount: w.account, bank: w.bank,
      amount: w.amount.toFixed(2), txnCount: w.count, fileName, uploadedBy, uploadedAt: uploadedAtDate,
    }));
    for (let i = 0; i < rows.length; i += 500) {
      await tx.insert(schema.balanceTxnWalletSums).values(rows.slice(i, i + 500));
    }

    // Other side stale (or never uploaded) -> clear it, so the page never
    // pairs a fresh DP with an old WD (or vice versa).
    const otherKind: EstimateKind = kind === 'dp' ? 'wd' : 'dp';
    const [last] = await tx
      .select({ at: sql<string | null>`max(${schema.balanceTxnWalletSums.uploadedAt})` })
      .from(schema.balanceTxnWalletSums)
      .where(and(eq(schema.balanceTxnWalletSums.product, product), eq(schema.balanceTxnWalletSums.kind, otherKind)));
    const lastOtherAt = last?.at ? new Date(last.at) : null;
    const keepOther = lastOtherAt !== null && uploadedAtDate.getTime() - lastOtherAt.getTime() <= STALE_OTHER_SIDE_MS;
    if (!keepOther) {
      await tx.delete(schema.balanceTxnWalletSums).where(and(eq(schema.balanceTxnWalletSums.product, product), eq(schema.balanceTxnWalletSums.kind, otherKind)));
      const { amount: otherAmount, count: otherCount } = COLUMNS[otherKind];
      await tx.execute(sql`
        UPDATE agent_wallets SET ${sql.raw(otherAmount)} = 0, ${sql.raw(otherCount)} = 0
        WHERE agent_id IN (SELECT id FROM agents WHERE product = ${product})
      `);
    }

    const result = await applyBalanceTxnTotals(tx, product, kind);
    return { result, keepOther };
  });

  invalidateBalanceCache();
  return {
    kind,
    businessDate,
    uploadedAt: formatUploadTimestamp(uploadedAtDate),
    shopCount: applied.result?.shopCount ?? 0,
    txnCount: dayWallets.reduce((s, w) => s + w.count, 0),
    walletCount: applied.result?.walletCount ?? 0,
    unattachedCount: applied.result?.unattachedCount ?? 0,
    otherSideUploaded: applied.keepOther,
  };
}
