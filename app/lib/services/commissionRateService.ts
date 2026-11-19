// REPORT → Commission Rates — DB side. Leaders, groups and shops come from
// the same source Agent Report uses (the Balance tab's rows via
// getAgentBalancesForBalancePage, leaders deduped with dedupeLeaders, groups
// from groupShops). A shop is its shop code (shopBaseName): its all-wallet
// rate covers every wallet (…-AGATE001-BK and -NG → AGATE001), and an
// optional per-wallet rate can override one wallet.
//
// commission_rates is append-only — this file only ever inserts.
import { asc, eq } from 'drizzle-orm';
import { getDb } from '../db/client';
import * as schema from '../db/schema';
import { getAgentBalancesForBalancePage } from './balanceService';
import { getBusinessToday, manilaFields } from '../businessDate';
import { dedupeLeaders, groupShops } from '../agentReport';
import {
  RateBook,
  WALLETS,
  groupCodeOf,
  hasAgentRate,
  isIsoDate,
  normKey,
  parseRate,
  resolveAgentRate,
  resolveTlRate,
  shopCodeOf,
  walletLabel,
  walletOf,
  type AgentRate,
  type RateLevel,
  type RateLine,
  type RateRow,
  type WalletCode,
} from '../commissionRates';

export type RosterGroup = { code: string; shops: string[] };
export type RosterLeader = { name: string; groups: RosterGroup[] };

export type CommissionRatesPage = {
  line: RateLine;
  today: string; // business date, YYYY-MM-DD (Manila, 2 AM reset — same day Agent Report uses)
  roster: RosterLeader[];
  rows: RateRow[];
  lastUpdate: string | null; // newest save on this line
};

// "Today" = the app's Manila business date (same as Agent Report's days).
export function businessTodayIso(): string {
  const { year, month, day } = manilaFields(getBusinessToday());
  return `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export async function getRoster(line: RateLine): Promise<RosterLeader[]> {
  const balanceRows = await getAgentBalancesForBalancePage(line);
  const { leaders } = dedupeLeaders(balanceRows.map((r) => r.leader));
  const canonical = new Map(leaders.map((l) => [l.toLowerCase(), l]));

  const shopsByLeader = new Map<string, string[]>();
  for (const r of balanceRows) {
    const leader = canonical.get((r.leader ?? '').trim().toLowerCase());
    const name = (r.displayName ?? '').trim();
    if (!leader || !name || name === '-') continue;
    if (!shopsByLeader.has(leader)) shopsByLeader.set(leader, []);
    shopsByLeader.get(leader)!.push(shopCodeOf(name));
  }

  return [...shopsByLeader.entries()]
    .map(([name, codes]) => ({ name, groups: groupShops(codes).map((g) => ({ code: g.group, shops: g.shops })) }))
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base', numeric: true }));
}

const num = (v: string | null) => (v == null ? null : Number(v));

export async function loadRateRows(line: RateLine): Promise<RateRow[]> {
  const db = getDb();
  const rows = await db.select().from(schema.commissionRates).where(eq(schema.commissionRates.line, line)).orderBy(asc(schema.commissionRates.id));
  return rows.map((r) => ({
    id: r.id,
    level: r.level,
    targetKey: r.targetKey,
    wallet: r.wallet,
    dpRate: num(r.dpRate),
    wdRate: num(r.wdRate),
    tlRate: num(r.tlRate),
    effectiveFrom: r.effectiveFrom,
    note: r.note,
    createdBy: r.createdBy,
    createdAt: r.createdAt.toISOString(),
  }));
}

export async function getCommissionRatesPage(line: RateLine): Promise<CommissionRatesPage> {
  const [roster, rows] = await Promise.all([getRoster(line), loadRateRows(line)]);
  return { line, today: businessTodayIso(), roster, rows, lastUpdate: new RateBook(rows).newestSave()?.createdAt ?? null };
}

// ---- resolver entry points (this page now, Agent Report later) ----

// Agent rate for a shop (+ wallet) on a date. Accepts a shop code or a full
// Balance shop name; the wallet defaults to the name's suffix (…-BK → BK).
export async function getAgentRate(line: RateLine, shopName: string, date: string, wallet?: WalletCode | null): Promise<AgentRate | null> {
  const [roster, rows] = await Promise.all([getRoster(line), loadRateRows(line)]);
  const shop = shopCodeOf(shopName);
  const leader = roster.find((l) => l.groups.some((g) => g.shops.includes(shop)))?.name ?? null;
  return resolveAgentRate(new RateBook(rows), { shop, group: groupCodeOf(shop), leader }, date, wallet === undefined ? walletOf(shopName) : wallet);
}

// TL rate for a leader on a date — leader rows only, null if not set.
export async function getTlRate(line: RateLine, leaderName: string, date: string): Promise<number | null> {
  return resolveTlRate(new RateBook(await loadRateRows(line)), leaderName, date);
}

// ---- save ----

export type SaveRateInput = {
  line: RateLine;
  level: RateLevel;
  target: string; // leader name / group code / shop code
  action: 'save' | 'remove'; // remove = "Remove own agent rate" (all wallets)
  dp?: unknown; // all-wallet rate; blank = follow the level above
  wd?: unknown;
  tl?: unknown; // TL Comm. rate, leader only
  wallets?: Partial<Record<WalletCode, { dp?: unknown; wd?: unknown }>>; // blank = use this row's all-wallet rate
  effectiveFrom: unknown;
  note?: unknown;
  mode?: 'keep' | 'all'; // leader / group only
};

export class RateInputError extends Error {}

type NewRow = typeof schema.commissionRates.$inferInsert;
const str = (v: number | null) => (v == null ? null : String(v));
const WALLET_KEYS: (WalletCode | null)[] = [null, ...WALLETS.map((w) => w.code)];

function parsePair(dpIn: unknown, wdIn: unknown, label: string): { dp: number | null; wd: number | null } {
  let dp: number | null, wd: number | null;
  try {
    dp = parseRate(dpIn, `${label} DP rate`);
    wd = parseRate(wdIn, `${label} WD rate`);
  } catch (e) {
    throw new RateInputError(e instanceof Error ? e.message : 'Invalid rate');
  }
  if ((dp == null) !== (wd == null)) throw new RateInputError(`Enter both the ${label} DP and WD rate, or leave both blank`);
  return { dp, wd };
}

export async function saveCommissionRate(input: SaveRateInput, username: string): Promise<{ inserted: number; cleared: number }> {
  const { line, level, action } = input;
  if (line !== 'cashout' && line !== 'sendmoney') throw new RateInputError('Invalid line');
  if (level !== 'leader' && level !== 'group' && level !== 'shop') throw new RateInputError('Invalid level');
  if (action !== 'save' && action !== 'remove') throw new RateInputError('Invalid action');
  const eff = input.effectiveFrom;
  if (!isIsoDate(eff)) throw new RateInputError('Effective from must be a date');
  const note = typeof input.note === 'string' && input.note.trim() ? input.note.trim().slice(0, 500) : null;

  const [roster, rows] = await Promise.all([getRoster(line), loadRateRows(line)]);
  const book = new RateBook(rows);

  // The target must exist in this line's roster (same names the page shows).
  const key = normKey(input.target);
  if (!key) throw new RateInputError('Missing target');
  const leaderEntry = level === 'leader' ? roster.find((l) => normKey(l.name) === key) : undefined;
  if (level === 'leader' && !leaderEntry) throw new RateInputError(`No leader “${input.target}” on this line`);
  if (level === 'group' && !roster.some((l) => l.groups.some((g) => g.code === key))) throw new RateInputError(`No group “${input.target}” on this line`);
  if (level === 'shop' && !roster.some((l) => l.groups.some((g) => g.shops.includes(key)))) throw new RateInputError(`No shop “${input.target}” on this line`);

  const isLeader = level === 'leader';
  const inserts: NewRow[] = [];
  const row = (lv: RateLevel, k: string, wallet: WalletCode | null, r: { dp: number | null; wd: number | null; tl?: number | null }, effectiveFrom: string, rowNote: string | null): NewRow => ({
    line,
    level: lv,
    targetKey: k,
    wallet,
    dpRate: str(r.dp),
    wdRate: str(r.wd),
    tlRate: str(r.tl ?? null),
    effectiveFrom,
    note: rowNote,
    createdBy: username,
  });

  // Clear one target's agent rate from `eff` on: a null row at `eff` (if it
  // has a rate then), plus a null row on every later date that sets one (a
  // scheduled change would otherwise come back). Leader rows keep their TL.
  const clearFrom = (lv: RateLevel, k: string, wallet: WalletCode | null, rowNote: string | null): boolean => {
    const now = book.rowAt(lv, k, eff, wallet);
    const targets = [...(hasAgentRate(now) ? [now] : []), ...book.scheduled(lv, k, eff, wallet).filter(hasAgentRate)];
    const keepTl = lv === 'leader' && wallet === null;
    for (const r of targets) {
      inserts.push(row(lv, k, wallet, { dp: null, wd: null, tl: keepTl ? r.tlRate : null }, r === now ? eff : r.effectiveFrom, rowNote));
    }
    return targets.length > 0;
  };

  let cleared = 0;
  if (action === 'remove') {
    for (const w of WALLET_KEYS) clearFrom(level, key, w, note ?? 'Own agent rate removed');
    if (!inserts.length) throw new RateInputError('This row has no own agent rate from that date');
  } else {
    // All-wallet rate (+ TL on a leader) — a row only when something changed.
    const main = parsePair(input.dp, input.wd, 'agent');
    let tl: number | null = null;
    if (isLeader) {
      try {
        tl = parseRate(input.tl, 'TL Comm. rate');
      } catch (e) {
        throw new RateInputError(e instanceof Error ? e.message : 'Invalid rate');
      }
    }
    const cur = book.rowAt(level, key, eff);
    const mainChanged =
      (cur?.dpRate ?? null) !== main.dp || (cur?.wdRate ?? null) !== main.wd || (isLeader && (cur?.tlRate ?? null) !== tl);
    if (mainChanged) inserts.push(row(level, key, null, { ...main, tl }, eff, note));

    // Optional per-wallet rates — only wallets the panel sent, only changes.
    for (const { code } of WALLETS) {
      const sent = input.wallets?.[code];
      if (!sent) continue;
      const w = parsePair(sent.dp, sent.wd, walletLabel(code));
      const wc = book.rowAt(level, key, eff, code);
      if ((wc?.dpRate ?? null) !== w.dp || (wc?.wdRate ?? null) !== w.wd) {
        if (w.dp == null && !hasAgentRate(wc)) continue; // nothing to clear
        inserts.push(row(level, key, code, w, eff, note));
      }
    }

    // "Apply to everything under it": clear every group / shop agent rate
    // below, all wallets (TL rates are leader-only, so never touched).
    if (input.mode === 'all' && (level === 'leader' || level === 'group')) {
      const groups = level === 'leader' ? leaderEntry!.groups : roster.flatMap((l) => l.groups).filter((g) => g.code === key);
      const groupCodes = [...new Set(groups.map((g) => g.code))];
      const shopCodes = [...new Set(groups.flatMap((g) => g.shops))];
      const clearNote = `Cleared by ${level} ${level === 'leader' ? leaderEntry!.name : key} (apply to everything under it)`;
      const clearAll = (lv: RateLevel, k: string) => WALLET_KEYS.map((w) => clearFrom(lv, k, w, clearNote)).some(Boolean);
      if (level === 'leader') for (const g of groupCodes) if (clearAll('group', g)) cleared++;
      for (const s of shopCodes) if (clearAll('shop', s)) cleared++;
    }

    if (!inserts.length) throw new RateInputError('Nothing changed');
  }

  await getDb().insert(schema.commissionRates).values(inserts);
  return { inserted: inserts.length, cleared };
}

// Agent Report SHOP level: each shop's agent rate today (shop's wallet →
// shop → group → leader, same chain as getAgentRate). Nothing set = 0%.
export async function getShopRatesToday(line: RateLine, leader: string, shopNames: string[]): Promise<Map<string, { dp: number; wd: number }>> {
  const book = new RateBook(await loadRateRows(line));
  const today = businessTodayIso();
  const out = new Map<string, { dp: number; wd: number }>();
  for (const name of shopNames) {
    const shop = shopCodeOf(name);
    const r = resolveAgentRate(book, { shop, group: groupCodeOf(shop), leader }, today, walletOf(name));
    out.set(name, { dp: r?.dp ?? 0, wd: r?.wd ?? 0 });
  }
  return out;
}
