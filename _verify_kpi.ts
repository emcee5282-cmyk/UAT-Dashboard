import { getTopUpSettlementTotals } from './app/lib/services/balanceService';

async function main() {
  for (const product of ['cashout', 'sendmoney'] as const) {
    const totals = await getTopUpSettlementTotals(product);
    let sumTopUp = 0;
    let sumSettlement = 0;
    for (const [, v] of totals) {
      sumTopUp += v.totalTopUp;
      sumSettlement += v.totalSettlement;
    }
    console.log(`${product}: totalTopUp=${sumTopUp.toFixed(2)}  totalSettlement=${sumSettlement.toFixed(2)}  (agents with activity: ${totals.size})`);
  }
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
