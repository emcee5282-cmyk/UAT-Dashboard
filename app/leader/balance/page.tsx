'use client';

// Agent app → Balance (design #view-balance). Real data:
// GET /api/leader/balances (scoped server-side to the session's own
// leader).
//
// Performance (rosters run to ~6,000 shops):
// - fetched once per tab open, cached in memory: reopening the tab renders
//   from cache instantly and refreshes in the background without blanking;
// - everything derivable is computed once per data load (sort by Agent WD,
//   lowercase search keys, summary tiles);
// - search runs over the FULL list in memory, debounced 150 ms;
// - only 30 rows render at first; an IntersectionObserver sentinel after
//   the last row appends the next 30 in one commit. Rows are memoized, so
//   rows already on screen never re-render.
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import AgentShell, { useAgent } from '@/app/components/agent/AgentShell';
import { I, Svg } from '@/app/components/agent/icons';
import { useI18n } from '@/app/components/agent/i18n';
import FilterDropdown from '@/app/components/agent/FilterDropdown';
import { MISSING_WALLET_LABEL, MISSING_WALLET_TYPES } from '@/app/lib/missingCases';
import type { AgentShopStatus } from '@/app/lib/agentShopStatus';
import { bdTodayYmd, formatLastActiveLabel } from '@/app/lib/lastActiveLabel';
import TncSheet from '@/app/components/agent/TncSheet';
import { TNC_REQUIRED } from '@/app/lib/tnc';

type Row = {
  agentId: number;
  agentCode: string;
  product: 'cashout' | 'sendmoney';
  companyBalance: number;
  inside: number;
  agentWd: number;
  status: AgentShopStatus;
  lastActive?: string | null; // Disconnected only
  wallets?: string[]; // nagad / bkash / rocket / upay (every wallet of the shop)
};
type Data = { rows: Row[]; total: { companyBalance: number }; shopCount: number; lastUpdate: string | null };
type Line = 'all' | 'cashout' | 'send';
type St = 'all' | AgentShopStatus;
type Item = { row: Row; key: string; line: Exclude<Line, 'all'> };
type Derived = {
  items: Item[]; // sorted by Agent WD, highest first
  itemsAz: Item[]; // same rows, shop name A – Z (numbers in order: 2 before 12)
  itemsBal: Item[]; // same rows, Company balance highest first
  // Summary tiles per Status filter × line chip (All / Cashout / Send Money)
  summary: Record<St, Record<Line, Summary>>;
  lastUpdate: string | null;
};
type Summary = { disc: number; company: number; shops: number };

const PAGE = 30;
const SEARCH_DEBOUNCE_MS = 150;
const STATUSES: St[] = ['all', 'active', 'disconnected', 'disabled'];

// Whole BDT, like the design's sample figures.
const fmt = (n: number) => Math.round(n).toLocaleString('en-US');

// Once per data load.
function derive(d: Data): Derived {
  const items: Item[] = d.rows
    .map((row) => ({ row, key: row.agentCode.toLowerCase(), line: row.product === 'cashout' ? ('cashout' as const) : ('send' as const) }))
    .sort((a, b) => b.row.agentWd - a.row.agentWd);
  // Total discrepancy = Σ Agent WD; Company balance = Σ Company; Shops = count —
  // for every Status filter × line chip, in one pass. (Status All + line All
  // equals the API's own total/shopCount, which are the same row sums.)
  const summary = Object.fromEntries(
    STATUSES.map((s) => [s, { all: { disc: 0, company: 0, shops: 0 }, cashout: { disc: 0, company: 0, shops: 0 }, send: { disc: 0, company: 0, shops: 0 } }])
  ) as Record<St, Record<Line, Summary>>;
  for (const it of items) {
    for (const s of ['all', it.row.status] as St[]) {
      for (const l of ['all', it.line] as Line[]) {
        const t = summary[s][l];
        t.disc += it.row.agentWd;
        t.company += it.row.companyBalance;
        t.shops++;
      }
    }
  }
  const az = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
  const itemsAz = [...items].sort((a, b) => az.compare(a.row.agentCode, b.row.agentCode));
  const itemsBal = [...items].sort((a, b) => b.row.companyBalance - a.row.companyBalance);
  return { items, itemsAz, itemsBal, summary, lastUpdate: d.lastUpdate };
}

// Module-level: survives switching tabs (client navigation).
let cache: Derived | null = null;

export default function LeaderBalancePage() {
  const { g } = useI18n();
  const [data, setData] = useState<Derived | null>(cache);
  const [error, setError] = useState(false);
  const [line, setLine] = useState<Line>('all');
  const [status, setStatus] = useState<St>('all');
  const [qInput, setQInput] = useState('');
  const [q, setQ] = useState('');
  const [wallet, setWallet] = useState('all');
  // 'all' = default "Discrep." (discrepancy high to low) so the pill stays
  // un-highlighted; 'bal' = H – L (Company balance high to low); 'az' = shop name A – Z.
  const [sort, setSort] = useState<'all' | 'bal' | 'az'>('all');

  // Fetch on open (with a cache this is a background refresh) and on
  // pull-to-refresh. A failed refresh keeps the list already shown.
  const alive = useRef(true);
  // Terms & conditions gate: the API answers 403 tnc_required until this
  // account accepted the active version (server-side). Then no balances are
  // shown — not even an earlier cached list — only the blocking modal.
  const [tncGate, setTncGate] = useState(false);
  const reload = useCallback(
    () =>
      fetch('/api/leader/balances', { cache: 'no-store' })
        .then(async (r) => {
          if (r.ok) return r.json() as Promise<Data>;
          if (r.status === 403 && ((await r.json().catch(() => null)) as { error?: string } | null)?.error === TNC_REQUIRED) {
            cache = null;
            if (alive.current) {
              setData(null);
              setTncGate(true);
            }
            return null;
          }
          return Promise.reject();
        })
        .then((d) => {
          if (!d) return;
          cache = derive(d);
          if (!alive.current) return;
          setData(cache);
          setError(false);
          setTncGate(false);
        })
        .catch(() => {
          if (alive.current) setError(true);
        }),
    []
  );
  useEffect(() => {
    alive.current = true;
    void reload();
    return () => {
      alive.current = false;
    };
  }, [reload]);

  useEffect(() => {
    const t = setTimeout(() => setQ(qInput.trim().toLowerCase()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [qInput]);

  // Status + Wallet + search over the full list (both orders are pre-sorted,
  // so no re-sort). Wallet: a shop with several wallets shows if ANY matches.
  const hasWallet = useCallback((it: Item) => wallet === 'all' || (it.row.wallets ?? []).includes(wallet), [wallet]);
  const matched = useMemo(() => {
    if (!data) return [];
    const base = sort === 'az' ? data.itemsAz : sort === 'bal' ? data.itemsBal : data.items;
    if (status === 'all' && wallet === 'all' && !q) return base;
    return base.filter((it) => (status === 'all' || it.row.status === status) && hasWallet(it) && (!q || it.key.includes(q)));
  }, [data, sort, status, wallet, hasWallet, q]);
  const list = useMemo(() => (line === 'all' ? matched : matched.filter((it) => it.line === line)), [matched, line]);

  // Back to the first 30 whenever the result set's filters change (not on
  // a background refresh, which keeps the user's place).
  const filterKey = `${line}|${status}|${wallet}|${q}|${sort}`;
  const [shown, setShown] = useState({ key: filterKey, n: PAGE });
  if (shown.key !== filterKey) setShown({ key: filterKey, n: PAGE });
  const n = shown.key === filterKey ? shown.n : PAGE;
  const visible = useMemo(() => list.slice(0, n), [list, n]);
  const more = list.length > n;

  // Summary tiles: Status × Method are precomputed; with a Wallet filter they
  // are summed here (search never changes the tiles, as before).
  const tiles = useMemo((): Summary | null => {
    if (!data) return null;
    if (wallet === 'all') return data.summary[status][line];
    const t = { disc: 0, company: 0, shops: 0 };
    for (const it of data.items) {
      if ((status !== 'all' && it.row.status !== status) || (line !== 'all' && it.line !== line) || !hasWallet(it)) continue;
      t.disc += it.row.agentWd;
      t.company += it.row.companyBalance;
      t.shops++;
    }
    return t;
  }, [data, status, line, wallet, hasWallet]);

  const header = (
    <>
      {/* Same placement as Missing: Method + Export beside the search bar; Wallet + Status in the Provider row. */}
      <div className="bal-sr">
        <label className="tk-search">
          <Svg inner={I.search} sw={2.2} />
          <input type="search" autoComplete="off" placeholder={g('search')} value={qInput} onChange={(e) => setQInput(e.target.value)} />
        </label>
        <div className="bal-tools">
          <FilterDropdown
            id="dd-method"
            value={line}
            placeholder={g('method')}
            options={[
              ['all', g('all')],
              ['cashout', g('cashout')],
              ['send', g('sendMoney')],
            ]}
            onChange={(v) => setLine(v as Line)}
          />
          <ExportButton items={matched} line={line} disabled={!data} />
        </div>
      </div>
      <div className="prov-row">
        <span className="prov-lbl">{g('provider')}</span>
        <FilterDropdown
          id="dd-wallet"
          value={wallet}
          placeholder={g('allWallet')}
          options={[['all', g('allWallet')], ...MISSING_WALLET_TYPES.map((w) => [w, MISSING_WALLET_LABEL[w]] as const)]}
          onChange={setWallet}
        />
        <FilterDropdown
          id="dd-status"
          value={status}
          placeholder={g('allStatus')}
          options={STATUSES.map((st) => [st, st === 'all' ? g('allStatus') : g(st)] as const)}
          onChange={(v) => setStatus(v as St)}
        />
        <FilterDropdown
          id="dd-sort"
          value={sort}
          placeholder={g('sortDisc')}
          options={[
            ['bal', g('sortBal')],
            ['az', g('sortAz')],
            ['all', g('sortDiscFull')], // menu: full word; the pill shows the short placeholder
          ]}
          onChange={(v) => setSort(v as 'all' | 'bal' | 'az')}
        />
      </div>
    </>
  );

  return (
    <AgentShell tab="balance" title={g('balance')} headerExtra={header} onRefresh={reload}>
      <div className="summary">
        <div className="tiles">
          <div className="tile red">
            <span>{g('totalDisc')}</span>
            <b>{tiles ? fmt(tiles.disc) : '–'}</b>
          </div>
          <div className="tile">
            <span>{g('companyBal')}</span>
            <b>{tiles ? fmt(tiles.company) : '–'}</b>
          </div>
          <div className="tile">
            <span>{g('shops')}</span>
            {/* the selected tab + Status filter (+ search): what the tabs' counts used to show */}
            <b>{data ? list.length : '–'}</b>
          </div>
        </div>
        <UpdatedPill lastUpdate={data?.lastUpdate ?? null} />
      </div>

      <div className="shop-list">
        {!data ? (
          error ? (
            <div className="ag-error">{g('loadFail')}</div>
          ) : (
            [0, 1, 2, 3, 4].map((i) => <SkeletonRow key={i} />)
          )
        ) : visible.length ? (
          <>
            {visible.map((it, i) => (
              <ShopRow key={`${it.row.product}-${it.row.agentId}`} s={it.row} no={i + 1} />
            ))}
            {more && <Sentinel onReach={() => setShown({ key: filterKey, n: n + PAGE })} />}
          </>
        ) : (
          <div className="empty">{g('noShops')}</div>
        )}
      </div>
      {tncGate && <TncSheet mode="gate" onAccepted={() => void reload()} />}
    </AgentShell>
  );
}

// Excel export of what's on screen: Status + search filters applied, page
// order; Cashout and Send Money as separate sheets (line chip All → both,
// otherwise just that one). exceljs loads only when tapped. Rendered inside
// the shell's header, so it can use the shell's toast.
function ExportButton({ items, line, disabled }: { items: Item[]; line: Line; disabled: boolean }) {
  const { g } = useI18n();
  const { toast } = useAgent();
  const [busy, setBusy] = useState(false);
  const run = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const { downloadLeaderBalanceExport } = await import('@/app/lib/leaderBalanceExport');
      const lines: ('cashout' | 'sendmoney')[] = line === 'all' ? ['cashout', 'sendmoney'] : [line === 'cashout' ? 'cashout' : 'sendmoney'];
      await downloadLeaderBalanceExport(
        items.map((it) => it.row),
        lines
      );
    } catch {
      toast(g('exportFail'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <button className="dd-btn exp-btn" onClick={run} disabled={disabled || busy} aria-busy={busy} aria-label={g('export')} title={g('export')}>
      <Svg inner={I.download} size={15} sw={2.2} />
    </button>
  );
}

// "Last update: X ago" — its own 60 s tick, so the list never re-renders for it.
function UpdatedPill({ lastUpdate }: { lastUpdate: string | null }) {
  const { g } = useI18n();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60000);
    return () => clearInterval(t);
  }, []);
  const upd = lastUpdate ? new Date(lastUpdate) : null;
  const mins = upd ? Math.max(0, Math.round((now - upd.getTime()) / 60000)) : null;
  const ago =
    mins === null ? '–' : mins < 1 ? g('updJust') : mins < 60 ? g('updMin', mins) : mins < 1440 ? g('updHr', Math.floor(mins / 60)) : g('updDay', Math.floor(mins / 1440));
  return (
    <div className="upd-row">
      <span className={`upd-pill${mins !== null && mins < 30 ? ' fresh' : ''}`}>
        <i />
        <span>
          {g('lastUpdate')}: {ago}
        </span>
      </span>
      <span className="upd-time">
        {upd
          ? upd
              .toLocaleString('en-GB', { timeZone: 'Asia/Dhaka', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true })
              .replace(',', ' ·')
          : ''}
      </span>
    </div>
  );
}

// Memoized: appending a batch or typing in search never re-renders a row
// already on screen (same row object + same number = skipped).
const ShopRow = memo(function ShopRow({ s, no }: { s: Row; no: number }) {
  const { g } = useI18n();
  return (
    <div className="shop">
      <div className="top">
        <div className="name">
          <span className="no">{no}</span>
          {s.agentCode}
        </div>
        {s.status === 'active' ? (
          <span className="pill on">{g('active')}</span>
        ) : s.status === 'disabled' ? (
          <span className="pill dis">{g('disabled')}</span>
        ) : (
          <span className="pill off">{g('disconnected')}</span>
        )}
      </div>
      {s.status === 'disconnected' && s.lastActive !== undefined && <LastActive ymd={s.lastActive} />}
      <div className="cols">
        <div>
          <span>{g('company')}</span>
          <b>{fmt(s.companyBalance)}</b>
        </div>
        <div>
          <span>{g('inside')}</span>
          <b className={s.inside ? undefined : 'zero'}>{fmt(s.inside)}</b>
        </div>
        <div>
          <span>{g('agentWd')}</span>
          <b className="wd">{fmt(s.agentWd)}</b>
        </div>
      </div>
    </div>
  );
});

// Disconnected card: last day the shop had a WD. Words translated, the date
// itself (e.g. "Mon, 8 Dec") is data and stays as is.
function LastActive({ ymd }: { ymd: string | null }) {
  const { g } = useI18n();
  const { text, tone } = formatLastActiveLabel(ymd, bdTodayYmd());
  const shown = text === 'Today' ? g('laToday') : text === 'Yesterday' ? g('laYesterday') : text === 'Never' ? g('laNever') : text;
  return (
    <div className={`last-act ${tone}`}>
      {g('lastActive')}: <b>{shown}</b>
    </div>
  );
}

// Loading row after the last rendered row; reaching it appends the next 30.
function Sentinel({ onReach }: { onReach: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const cb = useRef(onReach);
  useEffect(() => {
    cb.current = onReach;
  });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && cb.current(), { rootMargin: '0px 0px 400px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [onReach]);
  return (
    <div ref={ref} className="shop sk-more" aria-label="Loading more">
      <span className="sk" style={{ width: 120 }} />
    </div>
  );
}

function SkeletonRow() {
  return (
    <div className="shop" aria-hidden="true">
      <div className="top">
        <span className="sk" style={{ width: 150 }} />
        <span className="sk" style={{ width: 52, height: 18, borderRadius: 999 }} />
      </div>
      <div className="cols">
        {[0, 1, 2].map((i) => (
          <div key={i}>
            <span className="sk" style={{ width: 44, height: 9, marginLeft: i === 2 ? 'auto' : undefined }} />
            <span className="sk" style={{ width: 64, height: 14, marginTop: 6, marginLeft: i === 2 ? 'auto' : undefined }} />
          </div>
        ))}
      </div>
    </div>
  );
}
