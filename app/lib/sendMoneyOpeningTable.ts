// Send Money → Opening table: search, the 3 filters, their faceted option
// counts, sort and the KPI strip — moved here VERBATIM from the page so the
// server does it once and sends only the rows on screen
// (GET /api/v2/sendmoney/opening/table). Client-safe (no server imports):
// the page imports the helpers and types from here too.
import type { SendMoneyOpeningRow } from '@/app/lib/sendMoneyOpening';

export type SmOpeningRow = SendMoneyOpeningRow & { _id: number; walletType: string; isActive: boolean };

// Same fields /api/v2/sendmoney/opening returns (openingPageService.ts).
export type SmOpeningPgRow = {
  agentCode: string;
  leader: string;
  brand: string | null;
  openingBalance: number | null;
  securityDeposit: number | null;
  isActive: boolean;
};

// The mapping the page did on the /api/v2/sendmoney/opening response.
export function fromSmOpeningPgRow(r: SmOpeningPgRow, index: number): SmOpeningRow {
  return {
    agentName: r.agentCode,
    leader: r.leader,
    brand: r.brand,
    openingBalance: r.openingBalance,
    securityDeposit: r.securityDeposit,
    _id: index,
    walletType: computeWalletType(r.agentCode),
    isActive: r.isActive,
  };
}

// Wallet Type is the wallet name's own suffix ("N-T1PS2-NAVY040-NG" -> NG).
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
export const WALLET_TYPE_FILTER_LABELS = [...WALLET_TYPE_FILTER_OPTIONS.map((opt) => opt.label), '-'];

// Blank (null) and zero both show "-" (blank≠0 only matters for sums/counts).
export function fmt(value: number | null): string {
  if (value === null || value === 0) return '-';
  const formatted = Math.abs(value).toLocaleString('en-PH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return value < 0 ? `-${formatted}` : formatted;
}

export type SmOpeningSort = '' | 'brand' | 'leader' | 'agentName' | 'walletType' | 'openingBalance' | 'securityDeposit';
const SORTS: SmOpeningSort[] = ['', 'brand', 'leader', 'agentName', 'walletType', 'openingBalance', 'securityDeposit'];

export type SmOpeningQuery = {
  search: string;
  exBrands: string[]; // unchecked options ('-' = no brand)
  exLeaders: string[];
  exWalletTypes: string[]; // labels: Bkash / Nagad / Rocket / UPay / -
  sort: SmOpeningSort;
  dir: 'asc' | 'desc';
  page: number;
  size: number;
};

export type SmOpeningKpis = { count: number; totalOpening: number; totalSdp: number; noOpening: number };

export type SmOpeningTableResponse = {
  rows: SmOpeningRow[];
  total: number; // matching search + filters
  totalAll: number; // every shop (empty-state check)
  page: number;
  kpis: SmOpeningKpis;
  options: { brands: string[]; leaders: string[] };
  facets: { brand: Record<string, number>; leader: Record<string, number>; walletType: Record<string, number> };
  lastOpeningUpload: string | null;
};

function walletTypeLabel(row: SmOpeningRow): string {
  if (row.walletType === '−') return '-';
  const opt = WALLET_TYPE_FILTER_OPTIONS.find((o) => o.abbreviation === row.walletType);
  return opt ? opt.label : '-';
}

// One row against search + filters (the page also uses it for Export
// Selected, which only ever exported selected rows the current view shows).
export function smOpeningMatcher(q: Pick<SmOpeningQuery, 'search' | 'exBrands' | 'exLeaders' | 'exWalletTypes'>) {
  const query = q.search.toLowerCase();
  const exB = new Set(q.exBrands);
  const exL = new Set(q.exLeaders);
  const exT = new Set(q.exWalletTypes);
  const search = (row: SmOpeningRow) =>
    `${row.leader} ${row.agentName} ${row.walletType} ${fmt(row.openingBalance)} ${fmt(row.securityDeposit)} ${row.brand ?? ''}`.toLowerCase().includes(query);
  const brand = (row: SmOpeningRow) => !exB.has(row.brand ?? '-');
  const leader = (row: SmOpeningRow) => !exL.has(row.leader);
  const type = (row: SmOpeningRow) => !exT.has(walletTypeLabel(row));
  return { search, brand, leader, type, all: (row: SmOpeningRow) => search(row) && brand(row) && leader(row) && type(row) };
}

function compareNullableNumber(a: number | null, b: number | null, direction: 'asc' | 'desc'): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return direction === 'asc' ? a - b : b - a;
}

// Text columns: plain localeCompare (one shared collator, same result).
const collator = new Intl.Collator();
function textValue(row: SmOpeningRow, sort: SmOpeningSort): string {
  switch (sort) {
    case 'brand': return (row.brand ?? '').toLowerCase();
    case 'leader': return row.leader.toLowerCase();
    case 'agentName': return row.agentName.toLowerCase();
    case 'walletType': return row.walletType.toLowerCase();
    default: return '';
  }
}

export function sortSmOpeningRows(list: SmOpeningRow[], sort: SmOpeningSort, dir: 'asc' | 'desc'): SmOpeningRow[] {
  if (!sort) return list;
  if (sort === 'openingBalance' || sort === 'securityDeposit') {
    return [...list].sort((a, b) => compareNullableNumber(a[sort], b[sort], dir));
  }
  const sign = dir === 'asc' ? 1 : -1;
  return list
    .map((row) => ({ row, v: textValue(row, sort) }))
    .sort((a, b) => sign * collator.compare(a.v, b.v))
    .map((d) => d.row);
}

// Full-list sort per column, cached per rows array (filtering a stable sort
// keeps the same order as sorting the matches).
const sortCache = new WeakMap<SmOpeningRow[], Map<string, SmOpeningRow[]>>();
function sortedAll(rows: SmOpeningRow[], sort: SmOpeningSort, dir: 'asc' | 'desc'): SmOpeningRow[] {
  let m = sortCache.get(rows);
  if (!m) { m = new Map(); sortCache.set(rows, m); }
  const key = `${sort}|${dir}`;
  let hit = m.get(key);
  if (!hit) { hit = sortSmOpeningRows(rows, sort, dir); m.set(key, hit); }
  return hit;
}

export function runSmOpeningTable(rows: SmOpeningRow[], q: SmOpeningQuery): Omit<SmOpeningTableResponse, 'lastOpeningUpload'> & { sorted: SmOpeningRow[] } {
  const brands = Array.from(new Set(rows.map((row) => row.brand ?? '-'))).sort((a, b) => a.localeCompare(b));
  const leaders = Array.from(new Set(rows.map((row) => row.leader).filter(Boolean))).sort((a, b) => a.localeCompare(b));
  const m = smOpeningMatcher(q);
  const searched = q.search ? rows.filter(m.search) : rows;
  const filtered = searched.filter((r) => m.brand(r) && m.leader(r) && m.type(r));

  const count = (list: SmOpeningRow[], key: (r: SmOpeningRow) => string) => {
    const out: Record<string, number> = {};
    for (const r of list) { const k = key(r); out[k] = (out[k] ?? 0) + 1; }
    return out;
  };
  const facets = {
    brand: count(searched.filter((r) => m.leader(r) && m.type(r)), (r) => r.brand ?? '-'),
    leader: count(searched.filter((r) => m.brand(r) && m.type(r)), (r) => r.leader),
    walletType: count(searched.filter((r) => m.brand(r) && m.leader(r)), walletTypeLabel),
  };
  const kpis: SmOpeningKpis = {
    count: filtered.length,
    totalOpening: filtered.reduce((sum, row) => sum + (row.openingBalance ?? 0), 0),
    totalSdp: filtered.reduce((sum, row) => sum + (row.securityDeposit ?? 0), 0),
    noOpening: filtered.filter((row) => row.openingBalance === null).length,
  };

  const sorted = sortedAll(rows, q.sort, q.dir).filter(m.all);
  const totalPages = Math.max(1, Math.ceil(sorted.length / q.size));
  const page = Math.min(Math.max(1, q.page), totalPages);
  const start = (page - 1) * q.size;
  return { rows: sorted.slice(start, start + q.size), sorted, total: sorted.length, totalAll: rows.length, page, kpis, options: { brands, leaders }, facets };
}

export function smOpeningQueryToParams(q: SmOpeningQuery): URLSearchParams {
  const p = new URLSearchParams();
  if (q.search) p.set('q', q.search);
  if (q.exBrands.length) p.set('exB', JSON.stringify(q.exBrands));
  if (q.exLeaders.length) p.set('exL', JSON.stringify(q.exLeaders));
  if (q.exWalletTypes.length) p.set('exT', JSON.stringify(q.exWalletTypes));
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

export function smOpeningQueryFromParams(p: URLSearchParams): SmOpeningQuery {
  const sort = (p.get('sort') ?? 'leader') as SmOpeningSort;
  const size = Math.floor(Number(p.get('size')) || 50);
  return {
    search: (p.get('q') ?? '').slice(0, 200),
    exBrands: strList(p.get('exB')),
    exLeaders: strList(p.get('exL')),
    exWalletTypes: strList(p.get('exT')),
    sort: SORTS.includes(sort) ? sort : 'leader',
    dir: p.get('dir') === 'desc' ? 'desc' : 'asc',
    page: Math.max(1, Math.floor(Number(p.get('page')) || 1)),
    size: [50, 100, 250, 500].includes(size) ? size : 50,
  };
}
