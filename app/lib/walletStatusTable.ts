// Wallet Status (Cashout /wallet-status + Send Money /sendmoney/wallet-status),
// server-paged. The table rules below were moved VERBATIM from the two pages
// (identical on both apart from the per-product pieces passed in as
// WsConfig): search, the six toolbar filters with faceted counts, the
// default arrangement (active first, then the problem group, each by Shop
// Name) and the column sort. Shared by GET /api/v2/wallet-status/table and
// both pages.

export type WsBaseRow = {
  _id: number;
  key: string;
  shopName: string;
  brand: string;
  walletType: string;
  leader: string;
  dailyLimit: number;
  availableLimit: number;
  deposit: string;
  withdrawal: string;
  schedule: string;
  walletStatus: string;
  remark: string;
};

export type WsConfig<R extends WsBaseRow> = {
  /** Wallet Status filter list order (also the status sort rank). */
  statusOptions: readonly string[];
  problemGroup: ReadonlySet<string>;
  scheduleOptions: readonly string[];
  scheduleLabel: Record<string, string>;
  depositOptions: readonly string[];
  toProperCase: (text: string) => string;
  /** The page's own per-column sort value (its getValue switch). */
  sortValue: (row: R, column: string) => string | number;
  /** The page's own per-column display text (width measurement). */
  displayText: (row: R, column: string) => string;
  widthColumns: readonly string[];
};

export type WsFacetOption = { value: string; label: string; count: number };
export type WsFilterKey = 'leader' | 'walletType' | 'deposit' | 'withdrawal' | 'schedule' | 'walletStatus';

export type WsQuery = {
  search: string;
  ex: Record<WsFilterKey, string[]>;
  sort: string;
  dir: 'asc' | 'desc';
  /** true until the user clicks a sort header (default arrangement). */
  def: boolean;
  page: number;
  size: number;
};

// Available Limit panel input: totals per wallet type + status over EVERY
// row (the panel used to get the whole row list).
export type WsLimitGroup = {
  walletType: string;
  walletStatus: string;
  count: number;
  dailyLimit: number;
  availableLimit: number;
  reached: number;
};

export type WsTableResponse<R> = {
  rows: R[];
  total: number;
  page: number;
  totalPages: number;
  facets: Record<WsFilterKey, WsFacetOption[]>;
  limitGroups: WsLimitGroup[];
  /** Per column: the distinct display texts near the longest, over EVERY row. */
  widthTexts: Record<string, string[]>;
};

const FILTER_KEYS: WsFilterKey[] = ['leader', 'walletType', 'deposit', 'withdrawal', 'schedule', 'walletStatus'];
const FIELD: Record<WsFilterKey, keyof WsBaseRow> = {
  leader: 'leader',
  walletType: 'walletType',
  deposit: 'deposit',
  withdrawal: 'withdrawal',
  schedule: 'schedule',
  walletStatus: 'walletStatus',
};

const baseCollator = new Intl.Collator(undefined, { sensitivity: 'base' });
// Same as a bare String.prototype.localeCompare(other) call.
const plainCollator = new Intl.Collator();

type Prepared<R> = {
  options: Record<WsFilterKey, string[]>;
  limitGroups: WsLimitGroup[];
  widthTexts: Record<string, string[]>;
  sorts: Map<string, R[]>;
};
const preparedCache = new WeakMap<object, Prepared<WsBaseRow>>();

function prepare<R extends WsBaseRow>(rows: R[], cfg: WsConfig<R>): Prepared<R> {
  const hit = preparedCache.get(rows) as Prepared<R> | undefined;
  if (hit) return hit;
  // Option universes come from the whole dataset, as before.
  const leaders = Array.from(new Set(rows.map((r) => r.leader))).sort((a, b) => cfg.toProperCase(a).localeCompare(cfg.toProperCase(b)));
  const walletTypes = Array.from(new Set(rows.map((r) => r.walletType))).sort((a, b) => a.localeCompare(b));
  const statuses = cfg.statusOptions.filter((status) => rows.some((r) => r.walletStatus === status));
  const options: Record<WsFilterKey, string[]> = {
    leader: leaders,
    walletType: walletTypes,
    deposit: [...cfg.depositOptions],
    withdrawal: [...cfg.depositOptions],
    schedule: [...cfg.scheduleOptions],
    walletStatus: statuses,
  };

  const groups = new Map<string, WsLimitGroup>();
  for (const r of rows) {
    const key = `${r.walletType}|${r.walletStatus}`;
    let g = groups.get(key);
    if (!g) {
      g = { walletType: r.walletType, walletStatus: r.walletStatus, count: 0, dailyLimit: 0, availableLimit: 0, reached: 0 };
      groups.set(key, g);
    }
    g.count += 1;
    g.dailyLimit += r.dailyLimit;
    g.availableLimit += r.availableLimit;
    if (r.availableLimit <= 0) g.reached += 1;
  }

  // Column widths: the page measures each column's widest text in pixels.
  // Every distinct text within 3 characters of the longest is sent (pixel
  // width follows length closely), so widths stay the same whichever page
  // is on screen.
  const widthTexts: Record<string, string[]> = {};
  for (const key of cfg.widthColumns) {
    const texts = new Set(rows.map((r) => cfg.displayText(r, key) ?? ''));
    let max = 0;
    for (const t of texts) if (t.length > max) max = t.length;
    widthTexts[key] = [...texts].filter((t) => t.length >= max - 3).sort((a, b) => b.length - a.length).slice(0, 400);
  }

  const prepared: Prepared<R> = { options, limitGroups: [...groups.values()], widthTexts, sorts: new Map() };
  preparedCache.set(rows, prepared as unknown as Prepared<WsBaseRow>);
  return prepared;
}

// Full-list order per sort, computed once per rows array. Array sort is
// stable, so filtering this list gives the same order the page got by
// sorting the filtered rows.
function sortedAll<R extends WsBaseRow>(rows: R[], prep: Prepared<R>, cfg: WsConfig<R>, q: WsQuery): R[] {
  const cacheKey = q.def ? 'default' : `${q.sort}|${q.dir}`;
  const hit = prep.sorts.get(cacheKey);
  if (hit) return hit;
  let sorted: R[];
  if (q.def) {
    // Default (initial-load) arrangement — active/open statuses on top, the
    // problem group at the bottom, each sorted by Shop Name.
    const normalRows = rows.filter((row) => !cfg.problemGroup.has(row.walletStatus));
    const problemRows = rows.filter((row) => cfg.problemGroup.has(row.walletStatus));
    const byShopName = (a: { s: string }, b: { s: string }) => plainCollator.compare(a.s, b.s);
    const dec = (list: R[]) => list.map((row) => ({ row, s: row.shopName.toLowerCase() }));
    const n = dec(normalRows).sort(byShopName).map((d) => d.row);
    const p = dec(problemRows).sort(byShopName).map((d) => d.row);
    sorted = [...n, ...p];
  } else if (q.sort === 'remarks') {
    // Rows with no remark always sort to the end, whatever the direction.
    const dec = rows.map((row) => ({ row, empty: row.remark.trim() === '', v: row.remark.toLowerCase() }));
    dec.sort((a, b) => {
      if (a.empty && b.empty) return 0;
      if (a.empty) return 1;
      if (b.empty) return -1;
      const comparison = plainCollator.compare(a.v, b.v);
      return q.dir === 'asc' ? comparison : -comparison;
    });
    sorted = dec.map((d) => d.row);
  } else {
    const dec = rows.map((row) => ({ row, v: cfg.sortValue(row, q.sort) }));
    dec.sort((a, b) => {
      const valueA = a.v;
      const valueB = b.v;
      if (typeof valueA === 'string' || typeof valueB === 'string') {
        const comparison = baseCollator.compare(String(valueA), String(valueB));
        return q.dir === 'asc' ? comparison : -comparison;
      }
      const comparison = Number(valueA) - Number(valueB);
      return q.dir === 'asc' ? comparison : -comparison;
    });
    sorted = dec.map((d) => d.row);
  }
  prep.sorts.set(cacheKey, sorted);
  return sorted;
}

export function runWsTable<R extends WsBaseRow>(rows: R[], q: WsQuery, cfg: WsConfig<R>): WsTableResponse<R> & { sorted: R[] } {
  const prep = prepare(rows, cfg);
  const query = q.search.toLowerCase();
  const searched = query
    ? rows.filter((row) => `${row.shopName} ${row.brand} ${row.remark} ${row.leader} ${row.schedule}`.toLowerCase().includes(query))
    : rows;

  // A filter only applies while one of its own options is unchecked.
  const active = FILTER_KEYS.filter((key) => {
    const ex = q.ex[key];
    return ex.length > 0 && prep.options[key].some((name) => ex.includes(name));
  });
  const exSets = Object.fromEntries(FILTER_KEYS.map((key) => [key, new Set(q.ex[key])])) as Record<WsFilterKey, Set<string>>;
  const passes = (row: R, skip: WsFilterKey | null) =>
    active.every((key) => key === skip || !exSets[key].has(String(row[FIELD[key]])));

  // Each dropdown's counts apply every OTHER filter except its own.
  const facets = {} as Record<WsFilterKey, WsFacetOption[]>;
  for (const key of FILTER_KEYS) {
    const counts = new Map<string, number>();
    for (const row of searched) {
      if (!passes(row, key)) continue;
      const v = String(row[FIELD[key]]);
      counts.set(v, (counts.get(v) ?? 0) + 1);
    }
    facets[key] = prep.options[key].map((name) => ({
      value: name,
      label: key === 'leader' ? cfg.toProperCase(name) : key === 'schedule' ? cfg.scheduleLabel[name] : name,
      count: counts.get(name) ?? 0,
    }));
  }

  const searchedSet = query ? new Set(searched) : null;
  const sorted = sortedAll(rows, prep, cfg, q).filter((row) => (!searchedSet || searchedSet.has(row)) && passes(row, null));

  const total = sorted.length;
  const totalPages = Math.max(1, Math.ceil(total / q.size));
  const page = Math.min(q.page, totalPages);
  const start = (page - 1) * q.size;
  return {
    rows: sorted.slice(start, start + q.size),
    total,
    page,
    totalPages,
    facets,
    limitGroups: prep.limitGroups,
    widthTexts: prep.widthTexts,
    sorted,
  };
}

const PARAM: Record<WsFilterKey, string> = {
  leader: 'exL',
  walletType: 'exT',
  deposit: 'exD',
  withdrawal: 'exW',
  schedule: 'exS',
  walletStatus: 'exWS',
};

export function wsQueryToParams(q: WsQuery): URLSearchParams {
  const p = new URLSearchParams();
  if (q.search) p.set('q', q.search);
  for (const key of FILTER_KEYS) if (q.ex[key].length) p.set(PARAM[key], JSON.stringify(q.ex[key]));
  p.set('sort', q.sort);
  p.set('dir', q.dir);
  if (q.def) p.set('def', '1');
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

export function wsQueryFromParams(p: URLSearchParams, sortKeys: readonly string[], defaultSort: string): WsQuery {
  const sort = p.get('sort') ?? defaultSort;
  const size = Math.floor(Number(p.get('size')) || 50);
  return {
    search: (p.get('q') ?? '').slice(0, 200),
    ex: Object.fromEntries(FILTER_KEYS.map((key) => [key, strList(p.get(PARAM[key]))])) as Record<WsFilterKey, string[]>,
    sort: sortKeys.includes(sort) ? sort : defaultSort,
    dir: p.get('dir') === 'asc' ? 'asc' : 'desc',
    def: p.get('def') === '1',
    page: Math.max(1, Math.floor(Number(p.get('page')) || 1)),
    size: [50, 100, 250, 500].includes(size) ? size : 50,
  };
}
