// Cashout → Opening table (/summary): search, the 3 filters, their faceted
// option counts, sort and the KPI strip — moved here VERBATIM from the page
// so the server does it once and sends only the rows on screen
// (GET /api/v2/opening/table). Client-safe (no server imports): the page
// imports the helpers and types from here too.

export type CoOpeningRow = {
  agentName: string;
  walletType: string;
  openingBal: number;
  sdp: number;
  leader: string;
  brand: string;
  _id: number;
  isActive: boolean;
  // Set for a row SPLIT out of a multi-wallet shop (one row per file row,
  // agentName = that row's own raw text) — its own opening_wallet_lines.id.
  // null for the normal one-row-per-shop case.
  lineId: number | null;
  // The shop's real agents.agent_code (same as agentName for a normal row).
  parentAgentCode: string;
};

// Same fields /api/v2/opening returns (openingPageService.ts CashoutOpeningRow).
export type CoOpeningPgRow = {
  agentCode: string;
  leader: string;
  brand: string;
  openingBal: number;
  sdp: number;
  walletTypes: string[];
  isActive: boolean;
  walletOpening: { id: number; rawAgentName: string; amount: number; sdp: number; walletTypeSuffix: string | null }[];
};

// Selection / React key: a split row by its wallet line, else by shop code.
export function coOpeningRowKey(row: CoOpeningRow): string {
  return row.lineId !== null ? `L${row.lineId}` : `A${row.agentName}`;
}

// The page's own mapping: a multi-wallet shop splits into one row per file
// row (never merged); others stay one row. OLD / '-' rows are dropped.
export function toCoOpeningRows(pgRows: CoOpeningPgRow[]): CoOpeningRow[] {
  return pgRows
    .flatMap((r, index): CoOpeningRow[] => {
      if (r.walletOpening.length > 0) {
        return r.walletOpening.map((w, sub) => ({
          agentName: w.rawAgentName,
          walletType: w.walletTypeSuffix ?? '−',
          openingBal: w.amount,
          sdp: w.sdp,
          leader: r.leader,
          brand: r.brand,
          _id: index * 1000 + sub,
          isActive: r.isActive,
          lineId: w.id,
          parentAgentCode: r.agentCode,
        }));
      }
      return [{
        agentName: r.agentCode,
        walletType: computeWalletType(r.walletTypes),
        openingBal: r.openingBal,
        sdp: r.sdp,
        leader: r.leader,
        brand: r.brand,
        _id: index * 1000,
        isActive: r.isActive,
        lineId: null,
        parentAgentCode: r.agentCode,
      }];
    })
    .filter((row) => row.agentName && row.agentName !== '-' && row.agentName !== 'OLD');
}

const WALLET_TYPE_ORDER = [
  { match: 'BKASH', abbreviation: 'BK' },
  { match: 'NAGAD', abbreviation: 'NG' },
  { match: 'ROCKET', abbreviation: 'RK' },
  { match: 'UPAY', abbreviation: 'UP' },
];

export function computeWalletType(types: string[]): string {
  const normalized = new Set(types.map((raw) => raw.trim().toUpperCase()).filter((t) => t && t !== '-'));
  const abbreviations = WALLET_TYPE_ORDER
    .filter(({ match }) => normalized.has(match))
    .map(({ abbreviation }) => abbreviation);
  return abbreviations.length > 0 ? abbreviations.join(', ') : '−';
}

export const WALLET_TYPE_FILTER_OPTIONS = [
  { label: 'Bkash', abbreviation: 'BK' },
  { label: 'Nagad', abbreviation: 'NG' },
  { label: 'Rocket', abbreviation: 'RK' },
  { label: 'UPay', abbreviation: 'UP' },
];
export const WALLET_TYPE_FILTER_LABELS = [...WALLET_TYPE_FILTER_OPTIONS.map((opt) => opt.label), '-'];

export function fmt(num: number): string {
  if (num === 0) return '-';
  const formatted = Math.abs(num).toLocaleString('en-PH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return num < 0 ? `-${formatted}` : formatted;
}

export type CoOpeningSort = '' | 'brand' | 'leader' | 'agentName' | 'walletType' | 'openingBal' | 'sdp';
const SORTS: CoOpeningSort[] = ['', 'brand', 'leader', 'agentName', 'walletType', 'openingBal', 'sdp'];

export type CoOpeningQuery = {
  search: string;
  exBrands: string[];
  exLeaders: string[];
  exWalletTypes: string[]; // labels: Bkash / Nagad / Rocket / UPay / -
  sort: CoOpeningSort;
  dir: 'asc' | 'desc';
  page: number;
  size: number;
};

// count / noOpening are per SHOP (parentAgentCode); sums are per row (a split
// row carries its own line's figures, so nothing is double-counted).
export type CoOpeningKpis = { count: number; totalOpening: number; totalSdp: number; noOpening: number };

export type CoOpeningTableResponse = {
  rows: CoOpeningRow[];
  total: number; // matching rows
  totalAll: number; // every row (empty-state check)
  page: number;
  kpis: CoOpeningKpis;
  options: { brands: string[]; leaders: string[] };
  facets: { brand: Record<string, number>; leader: Record<string, number>; walletType: Record<string, number> };
  lastOpeningUpload: string | null;
};

export function coOpeningMatcher(q: Pick<CoOpeningQuery, 'search' | 'exBrands' | 'exLeaders' | 'exWalletTypes'>) {
  const query = q.search.toLowerCase();
  const exB = new Set(q.exBrands);
  const exL = new Set(q.exLeaders);
  const exT = new Set(q.exWalletTypes);
  const typeOn = WALLET_TYPE_FILTER_LABELS.some((name) => exT.has(name));
  const search = (row: CoOpeningRow) =>
    `${row.leader} ${row.agentName} ${row.walletType} ${fmt(row.openingBal)} ${fmt(row.sdp)} ${row.brand}`.toLowerCase().includes(query);
  const brand = (row: CoOpeningRow) => !exB.has(row.brand);
  const leader = (row: CoOpeningRow) => !exL.has(row.leader);
  // A row matches while ANY of its own wallet types is checked.
  const type = (row: CoOpeningRow) => {
    if (!typeOn) return true;
    if (row.walletType === '−') return !exT.has('-');
    const rowAbbreviations = row.walletType.split(', ');
    return WALLET_TYPE_FILTER_OPTIONS.some((opt) => rowAbbreviations.includes(opt.abbreviation) && !exT.has(opt.label));
  };
  return { search, brand, leader, type, all: (row: CoOpeningRow) => search(row) && brand(row) && leader(row) && type(row) };
}

const collator = new Intl.Collator();
export function sortCoOpeningRows(list: CoOpeningRow[], sort: CoOpeningSort, dir: 'asc' | 'desc'): CoOpeningRow[] {
  if (!sort) return list;
  const sign = dir === 'asc' ? 1 : -1;
  if (sort === 'openingBal' || sort === 'sdp') {
    return [...list].sort((a, b) => sign * (a[sort] - b[sort]));
  }
  const value = (row: CoOpeningRow) => {
    switch (sort) {
      case 'brand': return row.brand.toLowerCase();
      case 'leader': return row.leader.toLowerCase();
      case 'agentName': return row.agentName.toLowerCase();
      case 'walletType': return row.walletType.toLowerCase();
      default: return '';
    }
  };
  return list
    .map((row) => ({ row, v: value(row) }))
    .sort((a, b) => sign * collator.compare(a.v, b.v))
    .map((d) => d.row);
}

const sortCache = new WeakMap<CoOpeningRow[], Map<string, CoOpeningRow[]>>();
function sortedAll(rows: CoOpeningRow[], sort: CoOpeningSort, dir: 'asc' | 'desc'): CoOpeningRow[] {
  let m = sortCache.get(rows);
  if (!m) { m = new Map(); sortCache.set(rows, m); }
  const key = `${sort}|${dir}`;
  let hit = m.get(key);
  if (!hit) { hit = sortCoOpeningRows(rows, sort, dir); m.set(key, hit); }
  return hit;
}

export function runCoOpeningTable(rows: CoOpeningRow[], q: CoOpeningQuery): Omit<CoOpeningTableResponse, 'lastOpeningUpload'> & { sorted: CoOpeningRow[] } {
  const brands = Array.from(new Set(rows.map((row) => row.brand).filter((b) => b && b !== '−'))).sort((a, b) => a.localeCompare(b));
  const leaders = Array.from(new Set(rows.map((row) => row.leader).filter(Boolean))).sort((a, b) => a.localeCompare(b));
  const m = coOpeningMatcher(q);
  const searched = q.search ? rows.filter(m.search) : rows;
  const filtered = searched.filter((r) => m.brand(r) && m.leader(r) && m.type(r));

  const count = (list: CoOpeningRow[], key: (r: CoOpeningRow) => string) => {
    const out: Record<string, number> = {};
    for (const r of list) { const k = key(r); out[k] = (out[k] ?? 0) + 1; }
    return out;
  };
  const walletType: Record<string, number> = {};
  for (const r of searched) {
    if (!(m.brand(r) && m.leader(r))) continue;
    if (r.walletType === '−') { walletType['-'] = (walletType['-'] ?? 0) + 1; continue; }
    const rowAbbreviations = r.walletType.split(', ');
    for (const opt of WALLET_TYPE_FILTER_OPTIONS) {
      if (rowAbbreviations.includes(opt.abbreviation)) walletType[opt.label] = (walletType[opt.label] ?? 0) + 1;
    }
  }
  const facets = {
    brand: count(searched.filter((r) => m.leader(r) && m.type(r)), (r) => r.brand),
    leader: count(searched.filter((r) => m.brand(r) && m.type(r)), (r) => r.leader),
    walletType,
  };

  const openingByShop = new Map<string, number>();
  for (const row of filtered) openingByShop.set(row.parentAgentCode, (openingByShop.get(row.parentAgentCode) ?? 0) + row.openingBal);
  const kpis: CoOpeningKpis = {
    count: openingByShop.size,
    totalOpening: filtered.reduce((sum, row) => sum + row.openingBal, 0),
    totalSdp: filtered.reduce((sum, row) => sum + row.sdp, 0),
    noOpening: Array.from(openingByShop.values()).filter((total) => total === 0).length,
  };

  const sorted = sortedAll(rows, q.sort, q.dir).filter(m.all);
  const totalPages = Math.max(1, Math.ceil(sorted.length / q.size));
  const page = Math.min(Math.max(1, q.page), totalPages);
  const start = (page - 1) * q.size;
  return { rows: sorted.slice(start, start + q.size), sorted, total: sorted.length, totalAll: rows.length, page, kpis, options: { brands, leaders }, facets };
}

export function coOpeningQueryToParams(q: CoOpeningQuery): URLSearchParams {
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

export function coOpeningQueryFromParams(p: URLSearchParams): CoOpeningQuery {
  const sort = (p.get('sort') ?? 'leader') as CoOpeningSort;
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
