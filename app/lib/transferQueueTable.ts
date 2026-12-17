// Transfer Queue (Cashout /transfer-queue + Send Money /sendmoney/transfer-queue),
// server-paged. The rules below were moved VERBATIM from the two pages
// (identical on both): search scoped to the visible columns, Correct Group
// options + counts over the SEARCHED rows, the unchecked-group filter, and
// the sort. Shared by GET /api/v2/transfer-queue/table and both pages.
//
// Brand: Send Money's page ran brand through displayBrand(), whose label map
// is empty — identity — so row.brand is used here for both products.

export const TQ_COLUMN_IDS = {
  BRAND: 'brand',
  SHOP_NAME: 'shopName',
  COMPANY_BALANCE: 'companyBalance',
  BALANCE_INSIDE: 'balanceInside',
  DISCREPANCY: 'discrepancy',
  SDP_VS_BALANCE: 'sdpVsBalance',
  CURRENT_GROUP: 'currentGroup',
  CORRECT_GROUP: 'correctGroup',
  REMARKS: 'remarks',
} as const;

export type TqColumnKey = (typeof TQ_COLUMN_IDS)[keyof typeof TQ_COLUMN_IDS];
const ALL_KEYS: TqColumnKey[] = Object.values(TQ_COLUMN_IDS);
const isTqColumnKey = (v: string): v is TqColumnKey => (ALL_KEYS as string[]).includes(v);

export type QueueRow = {
  key: string;
  shopName: string;
  account: string;
  brand: string;
  currentGroup: string;
  correctGroup: string;
  companyBalance: number;
  discrepancy: number;
  sdpVsBalance: number;
  balanceInside: number;
  remarks: string;
};

// /api/v2/transfer-queue's row shape (transferQueueService.ts).
export type PgTransferQueueRow = {
  agentId: number;
  walletId: number;
  agentCode: string;
  account: string;
  brand: string;
  currentGroup: string;
  correctGroup: string;
  companyBalance: number;
  discrepancy: number;
  sdpVsBalance: number;
  balanceInside: number;
  remarks: string;
  walletStatus: string;
};

export function fromTqPgRow(row: PgTransferQueueRow): QueueRow {
  return {
    key: `${row.agentCode}-${row.walletId}`,
    shopName: row.agentCode,
    account: row.account,
    brand: row.brand,
    currentGroup: row.currentGroup,
    correctGroup: row.correctGroup,
    companyBalance: row.companyBalance,
    discrepancy: row.discrepancy,
    sdpVsBalance: row.sdpVsBalance,
    balanceInside: row.balanceInside,
    remarks: row.remarks,
  };
}

export function displayNum(num: number): string {
  if (Math.abs(num) < 0.01) return '−';
  const formatted = Math.abs(num).toLocaleString('en-PH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return num < 0 ? `-${formatted}` : formatted;
}

export function searchableCellText(row: QueueRow, key: TqColumnKey): string {
  switch (key) {
    case 'brand':
      return row.brand;
    case 'shopName':
      return row.account;
    case 'companyBalance':
      return displayNum(row.companyBalance);
    case 'balanceInside':
      return displayNum(row.balanceInside);
    case 'discrepancy':
      return displayNum(row.discrepancy);
    case 'sdpVsBalance':
      return row.sdpVsBalance > 0 ? displayNum(Math.abs(row.sdpVsBalance)) : '';
    case 'currentGroup':
      return row.currentGroup;
    case 'correctGroup':
      return row.correctGroup;
    case 'remarks':
      return row.remarks;
    default:
      return '';
  }
}

export type TqQuery = {
  search: string;
  /** Visible column keys in table order — search only looks at these. */
  visible: TqColumnKey[];
  /** Correct Groups the user unchecked. */
  exGroups: string[];
  sort: TqColumnKey;
  dir: 'asc' | 'desc';
  page: number;
  size: number;
};

export type TqFacetOption = { value: string; label: string; count: number };

export type TqTableResponse = {
  rows: QueueRow[];
  total: number;
  page: number;
  totalPages: number;
  groupOptions: TqFacetOption[];
};

const baseCollator = new Intl.Collator(undefined, { sensitivity: 'base' });
const TEXT_SORT_COLUMNS = new Set<TqColumnKey>(['brand', 'shopName', 'currentGroup', 'correctGroup', 'remarks']);

function sortValue(row: QueueRow, column: TqColumnKey): string | number {
  switch (column) {
    case 'brand':
      return row.brand.toLowerCase();
    case 'shopName':
      return row.account.toLowerCase();
    case 'companyBalance':
      return row.companyBalance;
    case 'balanceInside':
      return row.balanceInside;
    case 'discrepancy':
      return row.discrepancy;
    case 'sdpVsBalance':
      return row.sdpVsBalance;
    case 'currentGroup':
      return row.currentGroup.toLowerCase();
    case 'correctGroup':
      return row.correctGroup.toLowerCase();
    case 'remarks':
      return row.remarks.toLowerCase();
    default:
      return row.companyBalance;
  }
}

// Full-list sort per rows array + column + direction. Array sort is stable,
// so filtering this list keeps the same order the old page got by sorting
// the filtered rows.
const sortCache = new WeakMap<QueueRow[], Map<string, QueueRow[]>>();

function sortedAllRows(rows: QueueRow[], column: TqColumnKey, dir: 'asc' | 'desc'): QueueRow[] {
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
  const decorated = rows.map((row) => ({ row, v: sortValue(row, column) }));
  decorated.sort((a, b) => {
    const comparison = text ? baseCollator.compare(String(a.v), String(b.v)) : Number(a.v) - Number(b.v);
    return sign * comparison;
  });
  const sorted = decorated.map((d) => d.row);
  byKey.set(cacheKey, sorted);
  return sorted;
}

export function runTqTable(rows: QueueRow[], q: TqQuery): TqTableResponse & { sorted: QueueRow[] } {
  const query = q.search.toLowerCase();
  const matches = (row: QueueRow) =>
    q.visible.map((key) => searchableCellText(row, key)).join(' ').toLowerCase().includes(query);
  const searched = query ? rows.filter(matches) : rows;

  const counts = new Map<string, number>();
  for (const row of searched) {
    if (!row.correctGroup) continue;
    counts.set(row.correctGroup, (counts.get(row.correctGroup) ?? 0) + 1);
  }
  const options = Array.from(counts.keys()).sort((a, b) => a.localeCompare(b));
  const groupOptions = options.map((name) => ({ value: name, label: name, count: counts.get(name) ?? 0 }));

  const ex = new Set(q.exGroups);
  const filterOn = options.some((name) => ex.has(name));
  const searchedSet = query ? new Set(searched) : null;
  const sorted = sortedAllRows(rows, q.sort, q.dir).filter(
    (row) => (!searchedSet || searchedSet.has(row)) && (!filterOn || !ex.has(row.correctGroup)),
  );

  const total = sorted.length;
  const totalPages = Math.max(1, Math.ceil(total / q.size));
  const page = Math.min(q.page, totalPages);
  const start = (page - 1) * q.size;
  return { rows: sorted.slice(start, start + q.size), total, page, totalPages, groupOptions, sorted };
}

export function tqQueryToParams(q: TqQuery): URLSearchParams {
  const p = new URLSearchParams();
  if (q.search) {
    p.set('q', q.search);
    // Only matters while searching — kept out of the key otherwise so
    // hiding a column doesn't refetch an unchanged page.
    p.set('vis', q.visible.join(','));
  }
  if (q.exGroups.length) p.set('exG', JSON.stringify(q.exGroups));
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
    return Array.isArray(a) ? a.filter((x): x is string => typeof x === 'string').slice(0, 1000) : [];
  } catch {
    return [];
  }
};

export function tqQueryFromParams(p: URLSearchParams): TqQuery {
  const sort = p.get('sort') ?? 'companyBalance';
  const size = Math.floor(Number(p.get('size')) || 50);
  const vis = p.has('vis') ? (p.get('vis') ?? '').split(',').filter(isTqColumnKey) : ALL_KEYS;
  return {
    search: (p.get('q') ?? '').slice(0, 200),
    visible: vis,
    exGroups: strList(p.get('exG')),
    sort: isTqColumnKey(sort) ? sort : 'companyBalance',
    dir: p.get('dir') === 'asc' ? 'asc' : 'desc',
    page: Math.max(1, Math.floor(Number(p.get('page')) || 1)),
    size: [50, 100, 250, 500].includes(size) ? size : 50,
  };
}
