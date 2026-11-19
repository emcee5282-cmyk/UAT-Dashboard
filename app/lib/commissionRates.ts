// REPORT → Commission Rates — the rate resolver. Pure (no DB), shared by
// the page, the API and (later) Agent Report.
//
// commission_rates is append-only: a target's rate for day D is its latest
// row with effective_from <= D, ties broken by created_at (then id). A
// target is (level, key, wallet) — wallet null = the rate for all wallets,
// a wallet code = an optional per-wallet rate on that level. An agent rate
// of null on the row in force means "no own rate, follow the next step":
//   shop's wallet rate → shop → group's wallet rate → group →
//   leader's wallet rate → leader
// There is no line default: nothing set = no rate. The TL rate (one rate,
// "TL Comm.") lives on a leader's all-wallet rows only, never inherited.
//
// Commission (later, Agent Report): DP Comm = daily deposit × DP rate / 100,
// WD Comm = daily withdrawal × WD rate / 100, using the rate effective on
// that day for that shop's wallet — computed on read, so backdated changes
// recompute by themselves.
import { getShopGroup, shopBaseName } from './agentReport';
import type { DayMovement } from './agentReportMath';

export type RateLine = 'cashout' | 'sendmoney';
export type RateLevel = 'leader' | 'group' | 'shop';
export type WalletCode = 'BK' | 'NG' | 'RK' | 'UP';

export const WALLETS: { code: WalletCode; label: string }[] = [
  { code: 'BK', label: 'bKash' },
  { code: 'NG', label: 'Nagad' },
  { code: 'RK', label: 'Rocket' },
  { code: 'UP', label: 'Upay' },
];
export const walletLabel = (w: WalletCode) => WALLETS.find((x) => x.code === w)!.label;
export const isWalletCode = (v: unknown): v is WalletCode => v === 'BK' || v === 'NG' || v === 'RK' || v === 'UP';

export type RateRow = {
  id: number;
  level: RateLevel;
  targetKey: string;
  wallet: WalletCode | null;
  dpRate: number | null;
  wdRate: number | null;
  tlRate: number | null; // TL Comm. — one rate
  effectiveFrom: string; // YYYY-MM-DD
  note: string | null;
  createdBy: string;
  createdAt: string; // ISO instant
};

export type AgentRate = { dp: number; wd: number; level: RateLevel; key: string; wallet: WalletCode | null };
export type ShopPath = { shop?: string; group?: string; leader?: string | null };

// Every key is stored and looked up uppercase + trimmed.
export const normKey = (s: string | null | undefined) => (s ?? '').trim().toUpperCase();
export const targetId = (level: RateLevel, key: string | null | undefined, wallet: WalletCode | null = null) => `${level}:${normKey(key)}:${wallet ?? '*'}`;

// Shop code from a Balance shop name: N-M2AG-J3-AGATE001-BK → AGATE001.
export const shopCodeOf = (shopName: string) => shopBaseName(normKey(shopName));
export const groupCodeOf = (shopCode: string) => getShopGroup(normKey(shopCode)).group;
// Wallet from a Balance shop name: …-AGATE001-BK → BK, AVENT001NG → NG.
export function walletOf(shopName: string): WalletCode | null {
  const segs = normKey(shopName).split('-');
  const last = segs[segs.length - 1];
  if (isWalletCode(last)) return last;
  for (let i = segs.length - 1; i >= 0; i--) {
    const m = /^[A-Z]+\d+([A-Z]{2})$/.exec(segs[i]);
    if (m && isWalletCode(m[1])) return m[1];
  }
  return null;
}

const order = (a: RateRow, b: RateRow) =>
  a.effectiveFrom.localeCompare(b.effectiveFrom) || Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.id - b.id;

export const hasAgentRate = (r: RateRow | null | undefined): r is RateRow => !!r && r.dpRate != null && r.wdRate != null;

export class RateBook {
  private byTarget = new Map<string, RateRow[]>(); // oldest → newest

  constructor(rows: RateRow[]) {
    for (const r of rows) {
      const id = targetId(r.level, r.targetKey, r.wallet);
      if (!this.byTarget.has(id)) this.byTarget.set(id, []);
      this.byTarget.get(id)!.push(r);
    }
    for (const list of this.byTarget.values()) list.sort(order);
  }

  rows(level: RateLevel, key: string | null, wallet: WalletCode | null = null): RateRow[] {
    return this.byTarget.get(targetId(level, key, wallet)) ?? [];
  }

  // Every row of a level + key, all wallets.
  allRows(level: RateLevel, key: string | null): RateRow[] {
    return [null, ...WALLETS.map((w) => w.code)].flatMap((w) => this.rows(level, key, w));
  }

  // The row in force on `date` (latest effective_from <= date).
  rowAt(level: RateLevel, key: string | null, date: string, wallet: WalletCode | null = null): RateRow | null {
    const list = this.rows(level, key, wallet);
    for (let i = list.length - 1; i >= 0; i--) if (list[i].effectiveFrom <= date) return list[i];
    return null;
  }

  // This target's own agent rate on `date`, or null when it follows on.
  ownAgent(level: RateLevel, key: string | null, date: string, wallet: WalletCode | null = null): RateRow | null {
    const r = this.rowAt(level, key, date, wallet);
    return hasAgentRate(r) ? r : null;
  }

  // Own per-wallet rates on `date`.
  ownWallets(level: RateLevel, key: string | null, date: string): { wallet: WalletCode; row: RateRow }[] {
    return WALLETS.flatMap(({ code }) => {
      const row = this.ownAgent(level, key, date, code);
      return row ? [{ wallet: code, row }] : [];
    });
  }

  // Rows dated after `date`, nearest first, one per date (newest save wins).
  scheduled(level: RateLevel, key: string | null, date: string, wallet: WalletCode | null = null): RateRow[] {
    const byDate = new Map<string, RateRow>();
    for (const r of this.rows(level, key, wallet)) if (r.effectiveFrom > date) byDate.set(r.effectiveFrom, r);
    return [...byDate.values()];
  }

  // Last save for this level + key, any wallet (UPDATED BY / LAST MODIFIED).
  lastSaved(level: RateLevel, key: string | null): RateRow | null {
    let best: RateRow | null = null;
    for (const r of this.allRows(level, key)) {
      if (!best || Date.parse(r.createdAt) > Date.parse(best.createdAt) || (r.createdAt === best.createdAt && r.id > best.id)) best = r;
    }
    return best;
  }

  // History of this level + key (all wallets), newest saved first.
  history(level: RateLevel, key: string | null): RateRow[] {
    return this.allRows(level, key).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || b.id - a.id);
  }

  newestSave(): RateRow | null {
    let best: RateRow | null = null;
    for (const list of this.byTarget.values()) for (const r of list) if (!best || Date.parse(r.createdAt) > Date.parse(best.createdAt)) best = r;
    return best;
  }
}

// Agent rate starting at `level` (a shop row starts at shop, a group row at
// group, a leader row at leader). With a wallet, each level's wallet rate is
// checked before that level's all-wallet rate. Null if nothing is set.
export function resolveFrom(book: RateBook, level: RateLevel, path: ShopPath, date: string, wallet: WalletCode | null = null): AgentRate | null {
  const levels: [RateLevel, string | undefined | null][] = [];
  if (level === 'shop') levels.push(['shop', path.shop]);
  if (level === 'shop' || level === 'group') levels.push(['group', path.group]);
  levels.push(['leader', path.leader]);
  for (const [lv, key] of levels) {
    if (!key) continue;
    for (const w of wallet ? [wallet, null] : [null]) {
      const r = book.ownAgent(lv, key, date, w);
      if (r) return { dp: r.dpRate!, wd: r.wdRate!, level: lv, key: normKey(key), wallet: w };
    }
  }
  return null;
}

// Agent rate for one shop (+ wallet) on `date`.
export function resolveAgentRate(book: RateBook, path: ShopPath & { shop: string }, date: string, wallet: WalletCode | null = null): AgentRate | null {
  return resolveFrom(book, 'shop', path, date, wallet);
}

// TL rate: the leader's own all-wallet row only, never inherited.
export function resolveTlRate(book: RateBook, leader: string, date: string): number | null {
  const r = book.rowAt('leader', leader, date);
  return r?.tlRate ?? null;
}

// Agent Report: one shop's days with DP / WD / TL COMM from the rates in
// force on each day — DP COMM = deposit × DP rate, WD COMM = withdrawal × WD
// rate (shop's wallet → shop → group → leader), TL COMM = (DP + WD COMM) ×
// the leader's TL rate. *Base = the amount a rate actually applied to that
// day (0 when no rate), the denominator of the % line.
const round2 = (n: number) => Math.round(n * 100) / 100;
export function applyCommissions(book: RateBook, shopName: string, leader: string | null, days: DayMovement[]): DayMovement[] {
  const shop = shopCodeOf(shopName);
  const path = { shop, group: groupCodeOf(shop), leader };
  const wallet = walletOf(shopName);
  return days.map((d) => {
    const r = resolveAgentRate(book, path, d.date, wallet);
    const dpComm = r ? round2((d.deposit * r.dp) / 100) : 0;
    const wdComm = r ? round2((d.withdrawal * r.wd) / 100) : 0;
    const tl = leader ? resolveTlRate(book, leader, d.date) : null;
    const tlComm = tl != null ? round2(((dpComm + wdComm) * tl) / 100) : 0;
    return { ...d, dpComm, wdComm, tlComm, dpBase: r ? d.deposit : 0, wdBase: r ? d.withdrawal : 0, tlBase: tl != null ? dpComm + wdComm : 0 };
  });
}

// ---- display helpers (page) ----
export function fmtRate(v: number | null | undefined): string {
  if (v == null) return '−';
  return `${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}%`;
}

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// 'YYYY-MM-DD' → 'Nov 15, 2026' (a calendar date, no timezone shift).
export function fmtDay(iso: string, withYear = true): string {
  const [y, m, d] = iso.split('-').map(Number);
  return withYear ? `${MON[m - 1]} ${d}, ${y}` : `${MON[m - 1]} ${d}`;
}

// Instant → Manila wall-clock date / time.
export function fmtManilaDate(at: string): string {
  return new Date(at).toLocaleDateString('en-US', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', year: 'numeric' });
}
export function fmtManilaTime(at: string): string {
  return new Date(at).toLocaleTimeString('en-US', { timeZone: 'Asia/Manila', hour: 'numeric', minute: '2-digit', hour12: true });
}
// "November 11, 2026 3:01 PM"
export function fmtManilaLong(at: string): string {
  const d = new Date(at);
  const date = d.toLocaleDateString('en-US', { timeZone: 'Asia/Manila', month: 'long', day: 'numeric', year: 'numeric' });
  return `${date} ${fmtManilaTime(at)}`;
}

// ---- save input validation (API) ----
// A rate string → number (percent), null for blank. Throws on junk.
export function parseRate(v: unknown, label: string): number | null {
  if (v === null || v === undefined || (typeof v === 'string' && v.trim() === '')) return null;
  const n = typeof v === 'number' ? v : Number(String(v).trim());
  if (!Number.isFinite(n) || n < 0) throw new Error(`${label} must be a number of 0 or more`);
  if (n > 100) throw new Error(`${label} can't be more than 100%`);
  if (Math.abs(n * 10000 - Math.round(n * 10000)) > 1e-6) throw new Error(`${label} can have at most 4 decimals`);
  return Math.round(n * 10000) / 10000;
}

export const isIsoDate = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
