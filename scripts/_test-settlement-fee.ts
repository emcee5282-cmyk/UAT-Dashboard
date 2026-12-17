// Local-only check of the Settlement Fee (migration 0067), both products:
// a new settlement with a fee shows Amount and Fee apart on the Settlement
// tab, and the Balance tab's Settlement / Company Balance move by
// amount + fee. Creates its own rows and deletes them by exact id.
// Run: npx tsx --env-file=.env.local scripts/_test-settlement-fee.ts
import { getDb } from '../app/lib/db/client';
import * as schema from '../app/lib/db/schema';
import { and, eq, desc } from 'drizzle-orm';
import { createTransaction, updateTransactions, deleteTransaction } from '../app/lib/services/transactionActionsService';
import { getSettlementRows } from '../app/lib/services/transactionPageService';
import { getAgentBalancesForBalancePage, invalidateBalanceCache } from '../app/lib/services/balanceService';
import { loadShopNameToAgentId } from '../app/lib/services/shopNameLookup';

type Product = 'cashout' | 'sendmoney';
let failures = 0;
const check = (label: string, ok: boolean, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? '  — ' + detail : ''}`);
  if (!ok) failures++;
};

async function pickShop(product: Product): Promise<{ name: string; agentId: number; wallet: string }> {
  // A shop name that resolves, plus a wallet from its own latest settlement.
  const db = getDb();
  const names = await loadShopNameToAgentId(product);
  const recent = await db.select({ agentId: schema.walletTransactions.agentId, wallet: schema.walletTransactions.wallet })
    .from(schema.walletTransactions)
    .where(and(eq(schema.walletTransactions.product, product), eq(schema.walletTransactions.transactionType, 'settlement')))
    .orderBy(desc(schema.walletTransactions.id)).limit(200);
  for (const r of recent) {
    for (const [name, id] of names) {
      if (id === r.agentId && r.wallet) return { name, agentId: id, wallet: r.wallet };
    }
  }
  throw new Error(`no usable ${product} shop`);
}

function today(): string {
  const d = new Date(Date.now() + 8 * 3600_000); // Manila
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}/${d.getUTCFullYear()}`;
}

async function balanceFor(product: Product, agentId: number) {
  invalidateBalanceCache();
  const rows = await getAgentBalancesForBalancePage(product, { force: true });
  const mine = rows.filter((r) => (r as unknown as { agentId?: number }).agentId === agentId);
  const sum = (k: 'totalSettlement' | 'companyBalance') => mine.reduce((s, r) => s + Number((r as unknown as Record<string, number>)[k] ?? 0), 0);
  return { found: mine.length, settlement: sum('totalSettlement'), company: sum('companyBalance') };
}

async function run(product: Product) {
  console.log(`\n=== ${product}`);
  const shop = await pickShop(product);
  const before = await balanceFor(product, shop.agentId);
  const ids: number[] = [];
  try {
    const withFee = await createTransaction(product, 'settlement', { agentName: shop.name, wallet: shop.wallet, amount: '1000', fee: '25.50', date: today(), remarks: '' });
    ids.push(withFee.id);
    const noFee = await createTransaction(product, 'settlement', { agentName: shop.name, wallet: shop.wallet, amount: '500', fee: '', date: today(), remarks: '' });
    ids.push(noFee.id);

    const rows = await getSettlementRows(product);
    const a = rows.find((r) => r.id === withFee.id);
    const b = rows.find((r) => r.id === noFee.id);
    check('Settlement tab: amount stays 1000 (fee not merged)', a?.amount === '1000.00', `amount=${a?.amount}`);
    check('Settlement tab: fee shown apart = 25.50', a?.fee === '25.50', `fee=${a?.fee}`);
    check('Settlement tab: blank fee saved as null', b?.fee === null, `fee=${b?.fee}`);

    const after = await balanceFor(product, shop.agentId);
    check('Balance tab: shop found', after.found > 0, `${after.found} line(s)`);
    check('Balance tab: Settlement +1525.50 (1000 + 25.50 + 500)', Math.abs(after.settlement - before.settlement - 1525.5) < 0.005, `Δ=${(after.settlement - before.settlement).toFixed(2)}`);
    check('Balance tab: Company Balance −1525.50', Math.abs(before.company - after.company - 1525.5) < 0.005, `Δ=${(after.company - before.company).toFixed(2)}`);

    await updateTransactions(product, 'settlement', [withFee.id], { fee: '' });
    const cleared = (await getSettlementRows(product)).find((r) => r.id === withFee.id);
    check('Edit: clearing fee → null', cleared?.fee === null, `fee=${cleared?.fee}`);
    await updateTransactions(product, 'settlement', [noFee.id], { fee: '10' });
    const set = (await getSettlementRows(product)).find((r) => r.id === noFee.id);
    check('Edit: setting fee → 10.00', set?.fee === '10.00', `fee=${set?.fee}`);

    let rejected = false;
    try { await createTransaction(product, 'settlement', { agentName: shop.name, wallet: shop.wallet, amount: '1', fee: '-5', date: today() }); } catch { rejected = true; }
    check('Negative fee refused', rejected);
    rejected = false;
    try { await createTransaction(product, 'settlement', { agentName: shop.name, wallet: shop.wallet, amount: '1', fee: 'abc', date: today() }); } catch { rejected = true; }
    check('Non-number fee refused', rejected);
  } finally {
    for (const id of ids) await deleteTransaction(product, 'settlement', id);
    const restored = await balanceFor(product, shop.agentId);
    check('Cleanup: balance back to start', Math.abs(restored.company - before.company) < 0.005);
  }
}

async function main() {
  await run('cashout');
  await run('sendmoney');
  console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
  process.exit(failures ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
