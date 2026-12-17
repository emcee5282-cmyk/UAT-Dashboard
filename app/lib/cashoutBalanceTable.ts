// Cashout → Balance table (/agentbal): everything the page used to do in the
// browser over every shop (search, the 4 filters, their faceted option
// counts, sort, KPI totals) — moved here VERBATIM so the server does it once
// and sends the page only the rows it shows (GET /api/v2/agentbal/table).
// Same design as app/lib/sendMoneyBalanceTable.ts (Send Money's own rules
// differ: wallet type from the name suffix, Min DP / counts columns).
// Client-safe (no server imports): the page imports the display helpers and
// types from here too, so both sides always use the same code.
import { WALLET_STATUS_OPTIONS } from '@/app/lib/balanceEngine';

export const CO_COLUMN_IDS = {
  BRAND: 'brand',
  LEADER: 'leader',
  WALLET_NAME: 'walletName',
  WALLET_TYPE: 'walletType',
  SDP: 'sdp',
  OPENING: 'opening',
  TOTAL_DP: 'totalDP',
  TOTAL_WD: 'totalWD',
  TOP_UP: 'topUp',
  SETTLEMENT: 'settlement',
  COMPANY_BALANCE: 'companyBalance',
  BALANCE_INSIDE: 'balanceInside',
  AGENT_WITHDRAWAL: 'agentWithdrawal',
  SDP_VS_BALANCE: 'sdpVsBalance',
  WALLET_STATUS: 'walletStatus',
} as const;

export type CoColumnKey = (typeof CO_COLUMN_IDS)[keyof typeof CO_COLUMN_IDS];
const CO_COLUMN_KEYS = Object.values(CO_COLUMN_IDS) as CoColumnKey[];
export const isCoColumnKey = (v: string): v is CoColumnKey => (CO_COLUMN_KEYS as string[]).includes(v);

export type CoBalanceRow = {
  // Real agents.agent_code — differs from agentName (the display label) only
  // for a per-wallet split row, where agentName is the Opening file's own
  // per-wallet text (e.g. "N-K1AG-T1-SANGE006-BK"). The Balance Limit upload
  // roster must use this field.
  agentCode: string;
  agentName: string;
  openingBal: string;
  sdp: string;
  leader: string;
  agentTotalDP: number;
  agentTotalWD: number;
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

// Same fields /api/v2/agentbal returns (balanceService.ts
// getAgentBalancesForBalancePage) — only the ones this table reads.
export type CoPgRow = {
  agentCode: string;
  displayName: string;
  openingBalance: number;
  sdp: number;
  leader: string;
  totalDp: number;
  totalWd: number;
  totalTopUp: number;
  totalSettlement: number;
  balanceInside: number;
  companyBalance: number;
  agentWithdrawal: number;
  sdpVsBalance: number;
  walletStatus: string;
  brand: string;
  walletType: string[];
};

// The mapping the page did on the /api/v2/agentbal response.
export function fromCoPgRow(row: CoPgRow): CoBalanceRow {
  return {
    agentCode: row.agentCode,
    agentName: row.displayName,
    openingBal: String(row.openingBalance),
    sdp: String(row.sdp),
    leader: row.leader,
    agentTotalDP: row.totalDp,
    agentTotalWD: row.totalWd,
    totalTopUp: row.totalTopUp,
    totalStlm: row.totalSettlement,
    balanceInside: row.balanceInside,
    runningBalance: row.companyBalance,
    agentWithdrawal: row.agentWithdrawal,
    sdpVsBalance: row.sdpVsBalance,
    walletStatus: row.walletStatus,
    brand: row.brand,
    walletType: computeWalletType(row.walletType),
  };
}

// ---- display helpers (unchanged from the page) ----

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
// Leader is literally "NEW SHOP".
export function sdpDisplay(row: CoBalanceRow): string {
  return row.leader === 'NEW SHOP' ? 'NEW SHOP' : displayNum(row.sdp);
}

const WALLET_TYPE_ORDER = [
  { match: 'BKASH', abbreviation: 'BK' },
  { match: 'NAGAD', abbreviation: 'NG' },
  { match: 'ROCKET', abbreviation: 'RK' },
  { match: 'UPAY', abbreviation: 'UP' },
];
// Local-bank wallets (Bank "BRAK" / "IBBL") — Type column label only.
const LOCAL_BANK_TYPE_ORDER = [
  { match: 'BRAK', abbreviation: 'BRACK' },
  { match: 'IBBL', abbreviation: 'IBBL' },
];

export function computeWalletType(types: string[]): string {
  const normalized = new Set(types.map((raw) => raw.trim().toUpperCase()).filter((t) => t && t !== '-'));

  const abbreviations = [...WALLET_TYPE_ORDER, ...LOCAL_BANK_TYPE_ORDER]
    .filter(({ match }) => normalized.has(match))
    .map(({ abbreviation }) => abbreviation);

  return abbreviations.length > 0 ? abbreviations.join(', ') : '−';
}

export const WALLET_TYPE_FILTER_OPTIONS = [
  { label: 'Bkash', abbreviation: 'BK' },
  { label: 'Nagad', abbreviation: 'NG' },
  { label: 'Rocket', abbreviation: 'RK' },
  { label: 'UPay', abbreviation: 'UP' },
  { label: 'BRACK', abbreviation: 'BRACK' },
  { label: 'IBBL', abbreviation: 'IBBL' },
];

export const WALLET_TYPE_FILTER_LABELS = [...WALLET_TYPE_FILTER_OPTIONS.map((opt) => opt.label), '-'];

// Leader names come in ALL CAPS — display-only (sort/filter/export use raw).
export function toProperCase(str: string): string {
  return str
    .toLowerCase()
    .split(/([\s-]+)/)
    .map((part) => (/^[\s-]+$/.test(part) ? part : part.charAt(0).toUpperCase() + part.slice(1)))
    .join('');
}

export function getColumnDisplayText(row: CoBalanceRow, key: CoColumnKey): string {
  switch (key) {
    case 'brand': return row.brand;
    case 'leader': return toProperCase(row.leader);
    case 'walletName': return row.agentName;
    case 'walletType': return row.walletType;
    case 'sdp': return sdpDisplay(row);
    case 'opening': return displayNum(row.openingBal);
    case 'totalDP': return displayNum(row.agentTotalDP);
    case 'totalWD': return displayNum(row.agentTotalWD);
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

export type CoBalanceQuery = {
  search: string;
  // Unchecked options only (empty = no filter), exactly the page's state:
  exLeaders: string[];
  exBrands: string[];
  exWalletTypes: string[]; // labels: Bkash / Nagad / Rocket / UPay / BRACK / IBBL / -
  // Wallet Status: null = every status shown; otherwise the CHECKED ones.
  walletStatuses: string[] | null;
  sort: CoColumnKey;
  dir: 'asc' | 'desc';
  page: number; // 1-based
  size: number;
};

export type CoKpis = {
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

export type CoBalanceTableResponse = {
  rows: CoBalanceRow[]; // just this page
  total: number; // rows matching search + filters
  page: number; // clamped
  kpis: CoKpis; // over every matching row
  options: { leaders: string[]; brands: string[]; walletStatuses: string[] };
  facets: { leader: Record<string, number>; brand: Record<string, number>; walletStatus: Record<string, number>; walletType: Record<string, number> };
  // A few widest rows per column over ALL rows, so column widths stay fixed
  // to the full dataset (not just the page on screen).
  widthSamples: CoBalanceRow[];
  lastBalanceLimitUpload: string | null;
};

// Text columns compare like localeCompare(a, b, undefined, { sensitivity: 'base' })
// with one shared collator (per-call options are very slow over every row).
const baseCollator = new Intl.Collator(undefined, { sensitivity: 'base' });
const TEXT_SORT_COLUMNS = new Set<CoColumnKey>(['walletName', 'walletType', 'leader', 'walletStatus', 'brand']);

function sortValue(row: CoBalanceRow, column: CoColumnKey): string | number {
  switch (column) {
    case 'brand': return row.brand.toLowerCase();
    case 'leader': return row.leader.toLowerCase();
    case 'walletName': return row.agentName.toLowerCase();
    case 'walletType': return row.walletType.toLowerCase();
    case 'sdp': return parseNumber(row.sdp);
    case 'opening': return parseNumber(row.openingBal);
    case 'totalDP': return row.agentTotalDP;
    case 'totalWD': return row.agentTotalWD;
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
// same array until the balance cache is recomputed). Filtering this keeps the
// same order as sorting the matching rows (stable sort).
const sortCache = new WeakMap<CoBalanceRow[], Map<string, CoBalanceRow[]>>();
function sortedAllRows(rows: CoBalanceRow[], column: CoColumnKey, dir: 'asc' | 'desc'): CoBalanceRow[] {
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

export function runCoBalanceTable(rows: CoBalanceRow[], q: CoBalanceQuery): Omit<CoBalanceTableResponse, 'lastBalanceLimitUpload' | 'widthSamples'> & { sorted: CoBalanceRow[] } {
  const walletStatusOptions = (() => {
    const present = new Set(rows.map((row) => row.walletStatus));
    return WALLET_STATUS_OPTIONS.filter((status) => present.has(status));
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
  const matchesSearch = (row: CoBalanceRow) =>
    !query || `${row.leader} ${row.agentName} ${row.openingBal} ${row.sdp}`.toLowerCase().includes(query);
  const searched = query ? rows.filter(matchesSearch) : rows;

  const byLeader = (row: CoBalanceRow) => !leaderOn || !exL.has(row.leader);
  const byBrand = (row: CoBalanceRow) => !brandOn || !exB.has(row.brand);
  const byStatus = (row: CoBalanceRow) => !statusOn || ws!.has(row.walletStatus);
  // A shop with several wallet types shows while ANY of its types is checked.
  const byType = (row: CoBalanceRow) => {
    if (!typeOn) return true;
    if (row.walletType === '−') return !exT.has('-');
    const rowAbbreviations = row.walletType.split(', ');
    return WALLET_TYPE_FILTER_OPTIONS.some((opt) => rowAbbreviations.includes(opt.abbreviation) && !exT.has(opt.label));
  };

  const filtered = searched.filter((r) => byLeader(r) && byBrand(r) && byStatus(r) && byType(r));

  // Faceted option counts — search + the OTHER filters (own facet omitted).
  const count = (list: CoBalanceRow[], key: (r: CoBalanceRow) => string) => {
    const m: Record<string, number> = {};
    for (const r of list) {
      const k = key(r);
      m[k] = (m[k] ?? 0) + 1;
    }
    return m;
  };
  const walletTypeCounts: Record<string, number> = {};
  for (const r of searched) {
    if (!(byLeader(r) && byBrand(r) && byStatus(r))) continue;
    if (r.walletType === '−') {
      walletTypeCounts['-'] = (walletTypeCounts['-'] ?? 0) + 1;
      continue;
    }
    const rowAbbreviations = r.walletType.split(', ');
    for (const opt of WALLET_TYPE_FILTER_OPTIONS) {
      if (rowAbbreviations.includes(opt.abbreviation)) walletTypeCounts[opt.label] = (walletTypeCounts[opt.label] ?? 0) + 1;
    }
  }
  const facets = {
    leader: count(searched.filter((r) => byBrand(r) && byStatus(r) && byType(r)), (r) => r.leader),
    brand: count(searched.filter((r) => byLeader(r) && byStatus(r) && byType(r)), (r) => r.brand),
    walletStatus: count(searched.filter((r) => byLeader(r) && byBrand(r) && byType(r)), (r) => r.walletStatus),
    walletType: walletTypeCounts,
  };

  // KPIs — unchanged rules (Disconnected / No Record excluded from Balance Inside).
  const kpis: CoKpis = {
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
export function pickWidthSamples(rows: CoBalanceRow[]): CoBalanceRow[] {
  const picked = new Set<CoBalanceRow>();
  for (const key of CO_COLUMN_KEYS) {
    const top: { r: CoBalanceRow; n: number }[] = [];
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
export function coQueryToParams(q: CoBalanceQuery): URLSearchParams {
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

export function coQueryFromParams(p: URLSearchParams): CoBalanceQuery {
  const sort = p.get('sort') ?? 'companyBalance';
  const size = Math.floor(Number(p.get('size')) || 50);
  return {
    search: (p.get('q') ?? '').slice(0, 200),
    exLeaders: strList(p.get('exL')),
    exBrands: strList(p.get('exB')),
    exWalletTypes: strList(p.get('exT')),
    walletStatuses: p.has('ws') ? strList(p.get('ws')) : null,
    sort: isCoColumnKey(sort) ? sort : 'companyBalance',
    dir: p.get('dir') === 'asc' ? 'asc' : 'desc',
    page: Math.max(1, Math.floor(Number(p.get('page')) || 1)),
    size: [50, 100, 250, 500].includes(size) ? size : 50,
  };
}
