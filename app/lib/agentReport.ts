// REPORT → Agent Report — row shapes + pure helpers (leader dedupe, shop
// grouping), shared by the API service and the page. No DB/Node imports so
// client code can use it. Formulas live in ./agentReportMath.
import type { DayMovement } from './agentReportMath';

// One leader on the main table. `opening` / `days` stay null / empty until
// the DP / WD upload exists; totals are derived with agentReportMath.
export type AgentReportLeader = {
  leader: string;
  opening: number | null;
  sdp: number | null; // Opening SDP total (SDP column)
  days: DayMovement[];
};

export type AgentReportResponse = {
  leaders: AgentReportLeader[];
  lastImport: { completedAt: string } | null;
  skippedEmpty: number;
  mergedSets: string[][];
  sample?: boolean; // figures are temporary sample data (no badge on the page — spec v5 §8)
};

// Case-insensitive leader dedupe: `Mr Lee` and `MR LEE` are one leader,
// shown under the spelling seen most often (first seen wins a tie). Empty
// names are skipped and counted. `occurrences` is one entry per Balance row.
export function dedupeLeaders(occurrences: string[]): { leaders: string[]; skippedEmpty: number; mergedSets: string[][] } {
  const byKey = new Map<string, Map<string, number>>();
  let skippedEmpty = 0;
  for (const raw of occurrences) {
    const name = (raw ?? '').trim();
    if (!name) {
      skippedEmpty++;
      continue;
    }
    const key = name.toLowerCase();
    if (!byKey.has(key)) byKey.set(key, new Map());
    const spellings = byKey.get(key)!;
    spellings.set(name, (spellings.get(name) ?? 0) + 1);
  }
  const leaders: string[] = [];
  const mergedSets: string[][] = [];
  for (const spellings of byKey.values()) {
    let best = '';
    let bestCount = 0;
    for (const [name, count] of spellings) {
      if (count > bestCount) {
        best = name;
        bestCount = count;
      }
    }
    leaders.push(best);
    if (spellings.size > 1) mergedSets.push([...spellings.keys()]);
  }
  return { leaders, skippedEmpty, mergedSets };
}

// Group (family) name of a shop: uppercase + trim, split by "-", take the
// LAST segment shaped letters+digits (e.g. SOUR003), group = its letters.
// Up to 2 letters after the digits are allowed and dropped — Cashout's
// glued wallet code (AVENT001NG → AVENT) and Send Money's sub-shop letter
// (DREAM016E → DREAM) — so those join their family instead of becoming
// one-shop groups (explicit instruction). No such segment → the whole shop
// name, `matched: false`.
export function getShopGroup(shopName: string): { group: string; matched: boolean } {
  const name = shopName.trim().toUpperCase();
  const segments = name.split('-');
  for (let i = segments.length - 1; i >= 0; i--) {
    const m = /^([A-Z]+)\d+[A-Z]{0,2}$/.exec(segments[i]);
    if (m) return { group: m[1], matched: true };
  }
  return { group: name, matched: false };
}

export type ShopGroup = { group: string; shops: string[] };

// One leader's shops → groups A–Z, shops inside each group A–Z.
export function groupShops(shops: string[]): ShopGroup[] {
  const byGroup = new Map<string, Set<string>>();
  for (const shop of shops) {
    const name = shop.trim().toUpperCase();
    if (!name) continue;
    const { group } = getShopGroup(name);
    if (!byGroup.has(group)) byGroup.set(group, new Set());
    byGroup.get(group)!.add(name);
  }
  return [...byGroup.entries()]
    .map(([group, set]) => ({ group, shops: [...set].sort(compareShopNames) }))
    .sort((a, b) => compareShopNames(a.group, b.group));
}

// GROUP / SHOP levels: one leader's groups, each with its combined figures
// (group = sum of its shops) and every shop's own figures.
// `rate` = the shop's agent rate today (Commission Rates), shown beside DP /
// WD COMM on the SHOP level only.
export type ShopRate = { dp: number; wd: number };
export type LedgerShop = { shop: string; opening: number | null; sdp: number | null; days: DayMovement[]; rate?: ShopRate | null };
export type LedgerGroup = ShopGroup & { opening: number | null; sdp: number | null; days: DayMovement[]; shopRows: LedgerShop[] };

export type LeaderLedger = {
  leader: string; // canonical spelling (same dedupe as the LEADER level)
  groups: LedgerGroup[]; // empty = unknown leader
  shopCount: number;
  lastImport: { completedAt: string } | null;
};

// BY SHOP page's "merge wallets" option: the shop code without its wallet,
// so one shop's -BK / -NG lines add up as one row.
//   N-M2AG-J3-AGATE001-BK → AGATE001   N-M2AG-J3-AGATE001-NG → AGATE001
//   AVENT001NG → AVENT001 (glued wallet code)   DREAM016E → DREAM016E (sub-shop letter kept)
// Takes the LAST letters+digits segment (same segment getShopGroup uses);
// no such segment → the whole name.
export const WALLET_CODES = new Set(['NG', 'BK', 'RK', 'UP']);
export function shopBaseName(shopName: string): string {
  const name = shopName.trim().toUpperCase();
  const segments = name.split('-');
  for (let i = segments.length - 1; i >= 0; i--) {
    const m = /^([A-Z]+\d+)([A-Z]{0,2})$/.exec(segments[i]);
    if (m) return m[2] && !WALLET_CODES.has(m[2]) ? segments[i] : m[1];
  }
  return name;
}

// A–Z everywhere by the shop CODE, not the name's first letter: N-M2PS1-
// AIK001-UP sorts before N-B1PS2-AIK012-UP (AIK001 < AIK012). Ties (one
// shop's wallets, or names with no code) fall back to the full name.
// Case-insensitive, numbers compared as numbers.
export function compareShopNames(a: string, b: string): number {
  const opts = { sensitivity: 'base', numeric: true } as const;
  return shopBaseName(a).localeCompare(shopBaseName(b), 'en', opts) || a.localeCompare(b, 'en', opts);
}
