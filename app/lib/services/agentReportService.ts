// REPORT → Agent Report. Read-only. Leaders and shop names come straight
// from the Balance tab's own rows (getAgentBalancesForBalancePage — same
// cached call the Balance API uses, so this never disagrees with what
// Balance shows).
//
// Figures: TEMPORARY SAMPLE DATA (agentReportSample.ts) until the DP / WD
// Upload tab exists; commissions are always the real Commission Rates.
// Swap getSampleShops for the real per-shop daily source
// then — the pages only read `opening` + `sdp` + `days`.
import { getBalanceLimitLastImport } from '../db/read/balanceLimit';
import { dedupeLeaders, groupShops, type AgentReportResponse, type LeaderLedger } from '../agentReport';
import { combineShops, getSampleShops, type SampleShop } from './agentReportSample';
import { getShopRatesToday, loadRateRows } from './commissionRateService';
import { RateBook, applyCommissions } from '../commissionRates';

export type Product = 'cashout' | 'sendmoney';

const leaderKey = (name: string | null | undefined) => (name ?? '').trim().toLowerCase();

// Every shop with DP / WD / TL COMM from Commission Rates (rate in force on
// each day; TL rate from the shop's leader).
async function getShopsWithComm(product: Product): Promise<SampleShop[]> {
  const [shops, rateRows] = await Promise.all([getSampleShops(product), loadRateRows(product)]);
  const book = new RateBook(rateRows);
  return shops.map((s) => ({ ...s, days: applyCommissions(book, s.shop, s.leader || null, s.days) }));
}

export async function getAgentReport(product: Product): Promise<AgentReportResponse> {
  const [shops, lastImport] = await Promise.all([getShopsWithComm(product), getBalanceLimitLastImport(product)]);
  const { leaders, skippedEmpty, mergedSets } = dedupeLeaders(shops.map((s) => s.leader));

  const byLeader = new Map<string, SampleShop[]>();
  for (const s of shops) {
    const key = leaderKey(s.leader);
    if (!key) continue;
    if (!byLeader.has(key)) byLeader.set(key, []);
    byLeader.get(key)!.push(s);
  }

  return {
    leaders: leaders.map((leader) => ({ leader, ...combineShops(byLeader.get(leaderKey(leader)) ?? []) })),
    lastImport: lastImport ? { completedAt: lastImport.completedAt } : null,
    skippedEmpty,
    mergedSets,
    sample: true,
  };
}

// GROUP / SHOP levels — one leader's shops (the Balance tab's Shop Name
// column, matched case-insensitively like the LEADER level's dedupe) grouped
// by family name, with every group's and shop's figures.
export async function getLeaderLedger(product: Product, leader: string): Promise<LeaderLedger> {
  const key = leaderKey(leader);
  const [all, lastImport] = await Promise.all([getShopsWithComm(product), getBalanceLimitLastImport(product)]);
  const shops = all.filter((s) => leaderKey(s.leader) === key);
  const byShop = new Map(shops.map((s) => [s.shop, s]));
  const canonical = dedupeLeaders(shops.map((s) => s.leader)).leaders[0] ?? leader.trim();
  const rates = await getShopRatesToday(product, canonical, shops.map((s) => s.shop));
  const groups = groupShops(shops.map((s) => s.shop)).map((g) => {
    const members = g.shops.map((name) => byShop.get(name)!).filter(Boolean);
    return {
      ...g,
      ...combineShops(members),
      shopRows: members.map((s) => ({ shop: s.shop, opening: s.opening, sdp: s.sdp, days: s.days, rate: rates.get(s.shop) ?? null })),
    };
  });
  return {
    leader: canonical,
    groups,
    shopCount: groups.reduce((n, g) => n + g.shops.length, 0),
    lastImport: lastImport ? { completedAt: lastImport.completedAt } : null,
  };
}
