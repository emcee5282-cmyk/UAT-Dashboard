// Send Money → Balance table: everything the page used to do in the browser
// over all ~10,000 shops (search, the 4 filters, their faceted option counts,
// sort, KPI totals) — moved here VERBATIM so the server can do it once and
// send the page only the 50 rows it shows (GET /api/v2/sendmoney/balances/table).
// Client-safe (no server imports): the page imports the display helpers and
// types from here too, so both sides always use the same code.
import { WALLET_STATUS_OPTIONS, SENDMONEY_REACH_LIMIT_STATUSES } from '@/app/lib/balanceEngine';

export const SM_COLUMN_IDS = {
  BRAND: 'brand',
  LEADER: 'leader',
  WALLET_NAME: 'walletName',
  MIN_DP: 'minDp',
  WALLET_TYPE: 'walletType',
  SDP: 'sdp',
  OPENING: 'opening',
  TOTAL_DP: 'totalDP',
  DP_COUNT: 'dpCount',
  TOTAL_WD: 'totalWD',
  WD_COUNT: 'wdCount',
  TOP_UP: 'topUp',
  SETTLEMENT: 'settlement',
  COMPANY_BALANCE: 'companyBalance',
  BALANCE_INSIDE: 'balanceInside',
  AGENT_WITHDRAWAL: 'agentWithdrawal',
  SDP_VS_BALANCE: 'sdpVsBalance',
  WALLET_STATUS: 'walletStatus',
} as const;

export type SmColumnKey = (typeof SM_COLUMN_IDS)[keyof typeof SM_COLUMN_IDS];
const SM_COLUMN_KEYS = Object.values(SM_COLUMN_IDS) as SmColumnKey[];
export const isSmColumnKey = (v: string): v is SmColumnKey => (SM_COLUMN_KEYS as string[]).includes(v);

export type SmBalanceRow = {
  agentName: string;
  openingBal: string;
  sdp: string;
  leader: string;
  agentTotalDP: number;
  agentTotalWD: number;
  // Successful transactions behind Total DP / Total WD (Deposit / Payout
  // uploads, app/lib/services/balanceTxnService.ts).
  agentDpCount: number;
  agentWdCount: number;
  // Min DP from Upload > Manage Accounts (Account-Ebanking export; blank/N/A
  // there = 300). null = shop not in the last uploaded file.
  minDp: number | null;
  totalTopUp: number;
  totalStlm: number;
  balanceInside: number;
  runningBalance: number;
  agentWithdrawal: number;
  sdpVsBalance: number;
  walletStatus: string;
  brand: string;
  walletType: string;
};

// Same fields /api/v2/sendmoney/balances returns (balanceService.ts
// AgentBalanceRow) — only the ones this table reads.
export type SmPgRow = {
  agentCode: string;
  openingBalance: number;
  sdp: number;
  leader: string;
  totalDp: number;
  totalWd: number;
  totalDpCount?: number | null;
  totalWdCount?: number | null;
  minDp?: number | null;
  totalTopUp: number;
  totalSettlement: number;
  balanceInside: number;
  companyBalance: number;
  agentWithdrawal: number;
  sdpVsBalance: number;
  walletStatus: string;
  brand: string;
};

// The mapping the page did on the /api/v2/sendmoney/balances response.
export function fromPgRow(row: SmPgRow): SmBalanceRow {
  return {
    agentName: row.agentCode,
    openingBal: String(row.openingBalance),
    sdp: String(row.sdp),
    leader: row.leader,
    agentTotalDP: row.totalDp,
    agentTotalWD: row.totalWd,
    agentDpCount: row.totalDpCount ?? 0,
    agentWdCount: row.totalWdCount ?? 0,
    minDp: row.minDp ?? null,
    totalTopUp: row.totalTopUp,
    totalStlm: row.totalSettlement,
    balanceInside: row.balanceInside,
    runningBalance: row.companyBalance,
    agentWithdrawal: row.agentWithdrawal,
    sdpVsBalance: row.sdpVsBalance,
    walletStatus: row.walletStatus,
    brand: row.brand,
    walletType: computeWalletType(row.agentCode),
  };
}

// ---- display helpers (unchanged from the page) ----

// Transaction count — whole number with thousands separators, "−" for 0.
export function displayCount(val: number): string {
  return val > 0 ? val.toLocaleString('en-US') : '−';
}

// Min DP: whole amount as uploaded ("5,000"); "−" when the shop isn't in the
// last Manage Accounts file.
export function displayMinDp(val: number | null): string {
  return val === null ? '−' : val.toLocaleString('en-US', { maximumFractionDigits: 2 });
}

export function displayNum(val: string | number | null | undefined): string {
  if (val === null || val === undefined) return '−';

  let num: number;
  if (typeof val === 'number') {
    num = val;
  } else {
    const cleaned = val.replace(/"/g, '').replace(/,/g, '').trim();
    if (cleaned === '-' || cleaned === '') return '−';
    num = parseFloat(cleaned);
  }

  if (isNaN(num) || Math.abs(num) < 0.01) return '−';

  const formatted = Math.abs(num).toLocaleString('en-PH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return num < 0 ? `-${formatted}` : formatted;
}

export function parseNumber(val: string): number {
  const cleaned = (val ?? '').replace(/"/g, '').replace(/,/g, '').trim();
  if (cleaned === '-' || cleaned === '') return 0;
  const num = parseFloat(cleaned);
  return isNaN(num) ? 0 : num;
}

// A shop auto-created by the Balance Limit upload has no real SDP — its
// Leader is literally "NEW SHOP" (see the page for the full note).
export function sdpDisplay(row: SmBalanceRow): string {
  return row.leader === 'NEW SHOP' ? 'NEW SHOP' : displayNum(row.sdp);
}

// Type comes straight from the wallet name's own suffix, e.g.
// "N-T1PS2-NAVY040-NG" -> "NG". Only NG/RK/UP/BK ever appear.
const WALLET_TYPE_SUFFIXES = ['NG', 'RK', 'UP', 'BK'];

export function computeWalletType(agentName: string): string {
  const segments = agentName.trim().toUpperCase().split('-');
  const suffix = segments[segments.length - 1];
  return WALLET_TYPE_SUFFIXES.includes(suffix) ? suffix : '−';
}

export const WALLET_TYPE_FILTER_OPTIONS = [
  { label: 'Bkash', abbreviation: 'BK' },
  { label: 'Nagad', abbreviation: 'NG' },
  { label: 'Rocket', abbreviation: 'RK' },
  { label: 'UPay', abbreviation: 'UP' },
];

export const WALLET_TYPE_FILTER_LABELS = [...WALLET_TYPE_FILTER_OPTIONS.map((opt) => opt.label), '—'];

// Human-readable overrides for brand codes (none today; 'SH' shows as-is).
const BRAND_DISPLAY_LABELS: Record<string, string> = {};

export function displayBrand(code: string): string {
  return BRAND_DISPLAY_LABELS[code] ?? code;
}

// Leader names come in ALL CAPS — display-only (sort/filter/export use raw).
export function toProperCase(str: string): string {
  return str
    .toLowerCase()
    .split(/([\s-]+)/)
    .map((part) => (/^[\s-]+$/.test(part) ? part : part.charAt(0).toUpperCase() + part.slice(1)))
    .join('');
}

// Shared WALLET_STATUS_OPTIONS + the two Bundle Acc. and Reach Limit labels
// (Send Money only).
export const SENDMONEY_WALLET_STATUS_OPTIONS = [...WALLET_STATUS_OPTIONS, 'DP Bundle Acc.', 'WD Bundle Acc.', ...SENDMONEY_REACH_LIMIT_STATUSES];

export function getColumnDisplayText(row: SmBalanceRow, key: SmColumnKey): string {
  switch (key) {
    case 'brand': return displayBrand(row.brand);
    case 'leader': return toProperCase(row.leader);
    case 'walletName': return row.agentName;
    case 'minDp': return displayMinDp(row.minDp);
    case 'walletType': return row.walletType;
    case 'sdp': return sdpDisplay(row);
    case 'opening': return displayNum(row.openingBal);
    case 'totalDP': return displayNum(row.agentTotalDP);
    case 'totalWD': return displayNum(row.agentTotalWD);
    case 'dpCount': return displayCount(row.agentDpCount);
    case 'wdCount': return displayCount(row.agentWdCount);
    case 'topUp': return displayNum(row.totalTopUp);
    case 'settlement': return displayNum(row.totalStlm);
    case 'balanceInside': return displayNum(String(row.balanceInside ?? 0));
    case 'agentWithdrawal': return displayNum(String(row.agentWithdrawal));
    case 'sdpVsBalance': return row.sdpVsBalance > 0 ? displayNum(String(Math.abs(row.sdpVsBalance))) : '−';
    case 'walletStatus': return row.walletStatus;
    case 'companyBalance':
    default: return displayNum(row.runningBalance);
  }
}

// ---- the table query (search + filters + sort + page) ----

export type SmBalanceQuery = {
  search: string;
  // Unchecked options only (empty = no filter), exactly the page's state:
  exLeaders: string[];
  exBrands: string[];
  exWalletTypes: string[]; // labels: Bkash / Nagad / Rocket / UPay / —
  // Wallet Status: null = every status shown; otherwise the CHECKED ones.
  walletStatuses: string[] | null;
  sort: SmColumnKey;
  dir: 'asc' | 'desc';
  page: number; // 1-based
  size: number;
};

export type SmKpis = {
  totalDP: number;
  totalWD: number;
  totalSdp: number;
  totalTopUp: number;
  totalSettlement: number;
  totalBalanceInside: number;
  totalRunningBalance: number;
  totalOpening: number;
  totalAgentWithdrawal: number;
};

export type SmBalanceTableResponse = {
  rows: SmBalanceRow[]; // just this page
  total: number; // rows matching search + filters
  page: number; // clamped
  kpis: SmKpis; // over every matching row
  // Option lists over ALL rows (as the page built them) + faceted counts
  // (search + the OTHER filters) — same rules as before.
  options: { leaders: string[]; brands: string[]; walletStatuses: string[] };
  facets: { leader: Record<string, number>; brand: Record<string, number>; walletStatus: Record<string, number>; walletType: Record<string, number> };
  // A few widest rows per column over ALL rows, so column widths stay fixed
  // to the full dataset (not just the page on screen).
  widthSamples: SmBalanceRow[];
  lastBalanceLimitUpload: string | null;
};

function walletTypeLabel(row: SmBalanceRow): string {
  if (row.walletType === '−') return '—';
  const opt = WALLET_TYPE_FILTER_OPTIONS.find((o) => o.abbreviation === row.walletType);
  return opt ? opt.label : '—';
}

// Text columns compare like localeCompare(a, b, undefined, { sensitivity: 'base' })
// — one shared collator instead of building one per comparison (that made a
// Shop Name sort over ~18,000 rows take 1–4 s).
const baseCollator = new Intl.Collator(undefined, { sensitivity: 'base' });
const TEXT_SORT_COLUMNS = new Set<SmColumnKey>(['walletName', 'walletType', 'leader', 'walletStatus', 'brand']);

function sortValue(row: SmBalanceRow, column: SmColumnKey): string | number {
  switch (column) {
    case 'brand': return displayBrand(row.brand).toLowerCase();
    case 'leader': return row.leader.toLowerCase();
    case 'walletName': return row.agentName.toLowerCase();
    case 'walletType': return row.walletType.toLowerCase();
    case 'sdp': return parseNumber(row.sdp);
    case 'opening': return parseNumber(row.openingBal);
    case 'totalDP': return row.agentTotalDP;
    case 'totalWD': return row.agentTotalWD;
    case 'minDp': return row.minDp ?? -1;
    case 'dpCount': return row.agentDpCount;
    case 'wdCount': return row.agentWdCount;
    case 'topUp': return row.totalTopUp;
    case 'settlement': return row.totalStlm;
    case 'balanceInside': return row.balanceInside;
    case 'agentWithdrawal': return row.agentWithdrawal;
    case 'sdpVsBalance': return row.sdpVsBalance;
    case 'walletStatus': return row.walletStatus.toLowerCase();
    case 'companyBalance':
    default: return row.runningBalance;
  }
}

// Every row sorted by one column — cached per rows array (the route keeps the
// same array until the balance cache is recomputed).
const sortCache = new WeakMap<SmBalanceRow[], Map<string, SmBalanceRow[]>>();
function sortedAllRows(rows: SmBalanceRow[], column: SmColumnKey, dir: 'asc' | 'desc'): SmBalanceRow[] {
  let byKey = sortCache.get(rows);
  if (!byKey) {
    byKey = new Map();
    sortCache.set(rows, byKey);
  }
  const cacheKey = `${column}|${dir}`;
  const hit = byKey.get(cacheKey);
  if (hit) return hit;
  const sign = dir === 'asc' ? 1 : -1;
  const text = TEXT_SORT_COLUMNS.has(column);
  const decorated = rows.map((row) => ({ row, noRecord: row.walletStatus === 'No Record', v: sortValue(row, column) }));
  decorated.sort((a, b) => {
    // "No Record" always sinks to the bottom, whatever the sort.
    if (a.noRecord !== b.noRecord) return a.noRecord ? 1 : -1;
    const comparison = text ? baseCollator.compare(String(a.v), String(b.v)) : Number(a.v) - Number(b.v);
    return sign * comparison;
  });
  const sorted = decorated.map((d) => d.row);
  byKey.set(cacheKey, sorted);
  return sorted;
}

export function runSmBalanceTable(rows: SmBalanceRow[], q: SmBalanceQuery): Omit<SmBalanceTableResponse, 'lastBalanceLimitUpload' | 'widthSamples'> & { sorted: SmBalanceRow[] } {
  const walletStatusOptions = (() => {
    const present = new Set(rows.map((row) => row.walletStatus));
    return SENDMONEY_WALLET_STATUS_OPTIONS.filter((status) => present.has(status));
  })();
  const leaderOptions = Array.from(new Set(rows.map((row) => row.leader).filter(Boolean))).sort((a, b) => a.localeCompare(b));
  const brandOptions = Array.from(new Set(rows.map((row) => row.brand).filter(Boolean))).sort((a, b) => a.localeCompare(b));

  const exL = new Set(q.exLeaders);
  const exB = new Set(q.exBrands);
  const exT = new Set(q.exWalletTypes);
  const ws = q.walletStatuses ? new Set(q.walletStatuses) : null;
  const leaderOn = leaderOptions.some((name) => exL.has(name));
  const brandOn = brandOptions.some((name) => exB.has(name));
  const statusOn = ws !== null && walletStatusOptions.some((status) => !ws.has(status));
  const typeOn = WALLET_TYPE_FILTER_LABELS.some((name) => exT.has(name));

  const query = q.search.toLowerCase();
  const matchesSearch = (row: SmBalanceRow) =>
    !query || `${row.leader} ${row.agentName} ${row.openingBal} ${row.sdp}`.toLowerCase().includes(query);
  const searched = query ? rows.filter(matchesSearch) : rows;

  const byLeader = (row: SmBalanceRow) => !leaderOn || !exL.has(row.leader);
  const byBrand = (row: SmBalanceRow) => !brandOn || !exB.has(row.brand);
  const byStatus = (row: SmBalanceRow) => !statusOn || ws!.has(row.walletStatus);
  const byType = (row: SmBalanceRow) => !typeOn || !exT.has(walletTypeLabel(row));

  const filtered = searched.filter((r) => byLeader(r) && byBrand(r) && byStatus(r) && byType(r));

  // Faceted option counts — search + the OTHER filters (own facet omitted).
  const count = (list: SmBalanceRow[], key: (r: SmBalanceRow) => string | null) => {
    const m: Record<string, number> = {};
    for (const r of list) {
      const k = key(r);
      if (k !== null) m[k] = (m[k] ?? 0) + 1;
    }
    return m;
  };
  const facets = {
    leader: count(searched.filter((r) => byBrand(r) && byStatus(r) && byType(r)), (r) => r.leader),
    brand: count(searched.filter((r) => byLeader(r) && byStatus(r) && byType(r)), (r) => r.brand),
    walletStatus: count(searched.filter((r) => byLeader(r) && byBrand(r) && byType(r)), (r) => r.walletStatus),
    walletType: count(searched.filter((r) => byLeader(r) && byBrand(r) && byStatus(r)), (r) => {
      if (r.walletType === '−') return '—';
      const opt = WALLET_TYPE_FILTER_OPTIONS.find((o) => o.abbreviation === r.walletType);
      return opt ? opt.label : null;
    }),
  };

  // KPIs — unchanged rules (Disconnected / No Record excluded from Balance Inside).
  const kpis: SmKpis = {
    totalDP: filtered.reduce((sum, row) => sum + row.agentTotalDP, 0),
    totalWD: filtered.reduce((sum, row) => sum + row.agentTotalWD, 0),
    totalSdp: filtered.reduce((sum, row) => sum + parseNumber(row.sdp), 0),
    totalTopUp: filtered.reduce((sum, row) => sum + row.totalTopUp, 0),
    totalSettlement: filtered.reduce((sum, row) => sum + row.totalStlm, 0),
    totalBalanceInside: filtered
      .filter((row) => row.walletStatus !== 'Disconnected' && row.walletStatus !== 'No Record')
      .reduce((sum, row) => sum + row.balanceInside, 0),
    totalRunningBalance: filtered.reduce((sum, row) => sum + row.runningBalance, 0),
    totalOpening: filtered.reduce((sum, row) => sum + parseNumber(row.openingBal), 0),
    totalAgentWithdrawal: filtered.reduce((sum, row) => sum + row.agentWithdrawal, 0),
  };

  // Same order as sorting the matching rows themselves (stable sort, filter
  // keeps relative order), but the full sort is done once per column/direction
  // and reused by every page / search / filter request.
  const sorted = sortedAllRows(rows, q.sort, q.dir).filter((r) => matchesSearch(r) && byLeader(r) && byBrand(r) && byStatus(r) && byType(r));

  const totalPages = Math.max(1, Math.ceil(sorted.length / q.size));
  const page = Math.min(Math.max(1, q.page), totalPages);
  const start = (page - 1) * q.size;

  return {
    rows: sorted.slice(start, start + q.size),
    sorted,
    total: sorted.length,
    page,
    kpis,
    options: { leaders: leaderOptions, brands: brandOptions, walletStatuses: walletStatusOptions },
    facets,
  };
}

// Widest display text per column (by characters, top 3) over ALL rows — the
// page measures these in pixels to size every column for the full dataset.
export function pickWidthSamples(rows: SmBalanceRow[]): SmBalanceRow[] {
  const picked = new Set<SmBalanceRow>();
  for (const key of SM_COLUMN_KEYS) {
    const top: { r: SmBalanceRow; n: number }[] = [];
    for (const r of rows) {
      const n = getColumnDisplayText(r, key).length;
      if (top.length < 3 || n > top[top.length - 1].n) {
        top.push({ r, n });
        top.sort((a, b) => b.n - a.n);
        if (top.length > 3) top.pop();
      }
    }
    for (const t of top) picked.add(t.r);
  }
  return [...picked];
}

// URL <-> query (the page builds it, the route parses it).
export function smQueryToParams(q: SmBalanceQuery): URLSearchParams {
  const p = new URLSearchParams();
  if (q.search) p.set('q', q.search);
  if (q.exLeaders.length) p.set('exL', JSON.stringify(q.exLeaders));
  if (q.exBrands.length) p.set('exB', JSON.stringify(q.exBrands));
  if (q.exWalletTypes.length) p.set('exT', JSON.stringify(q.exWalletTypes));
  if (q.walletStatuses) p.set('ws', JSON.stringify(q.walletStatuses));
  p.set('sort', q.sort);
  p.set('dir', q.dir);
  p.set('page', String(q.page));
  p.set('size', String(q.size));
  return p;
}

const strList = (v: string | null): string[] => {
  if (!v) return [];
  try {
    const a = JSON.parse(v);
    return Array.isArray(a) ? a.filter((x): x is string => typeof x === 'string').slice(0, 5000) : [];
  } catch {
    return [];
  }
};

export function smQueryFromParams(p: URLSearchParams): SmBalanceQuery {
  const sort = p.get('sort') ?? 'companyBalance';
  const size = Math.floor(Number(p.get('size')) || 50);
  return {
    search: (p.get('q') ?? '').slice(0, 200),
    exLeaders: strList(p.get('exL')),
    exBrands: strList(p.get('exB')),
    exWalletTypes: strList(p.get('exT')),
    walletStatuses: p.has('ws') ? strList(p.get('ws')) : null,
    sort: isSmColumnKey(sort) ? sort : 'companyBalance',
    dir: p.get('dir') === 'asc' ? 'asc' : 'desc',
    page: Math.max(1, Math.floor(Number(p.get('page')) || 1)),
    size: [50, 100, 250, 500].includes(size) ? size : 50,
  };
}
