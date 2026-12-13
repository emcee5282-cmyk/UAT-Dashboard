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
import { popLayer, pushLayer } from '@/app/components/agent/backStack';
import type { AgentShopStatus } from '@/app/lib/agentShopStatus';
import { bdTodayYmd, formatLastActiveLabel } from '@/app/lib/lastActiveLabel';

type Row = {
  agentId: number;
  agentCode: string;
  product: 'cashout' | 'sendmoney';
  companyBalance: number;
  inside: number;
  agentWd: number;
  status: AgentShopStatus;
  lastActive?: string | null; // Disconnected only
};
type Data = { rows: Row[]; total: { companyBalance: number }; shopCount: number; lastUpdate: string | null };
type Line = 'all' | 'cashout' | 'send';
type St = 'all' | AgentShopStatus;
type Item = { row: Row; key: string; line: Exclude<Line, 'all'> };
type Derived = {
  items: Item[]; // sorted by Agent WD, highest first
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
  return { items, summary, lastUpdate: d.lastUpdate };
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
  const [ddOpen, setDdOpen] = useState(false);

  // Fetch on open (with a cache this is a background refresh) and on
  // pull-to-refresh. A failed refresh keeps the list already shown.
  const alive = useRef(true);
  const reload = useCallback(
    () =>
      fetch('/api/leader/balances', { cache: 'no-store' })
        .then((r) => (r.ok ? (r.json() as Promise<Data>) : Promise.reject()))
        .then((d) => {
          cache = derive(d);
          if (!alive.current) return;
          setData(cache);
          setError(false);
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

  const closeDd = () => {
    setDdOpen(false);
    popLayer('dd');
  };
  useEffect(() => {
    if (!ddOpen) return;
    const h = () => closeDd();
    document.addEventListener('click', h);
    return () => document.removeEventListener('click', h);
  }, [ddOpen]);

  // Status + search over the full list (already sorted, so no re-sort).
  const matched = useMemo(() => {
    if (!data) return [];
    if (status === 'all' && !q) return data.items;
    return data.items.filter((it) => (status === 'all' || it.row.status === status) && (!q || it.key.includes(q)));
  }, [data, status, q]);
  const list = useMemo(() => (line === 'all' ? matched : matched.filter((it) => it.line === line)), [matched, line]);

  // Back to the first 30 whenever the result set's filters change (not on
  // a background refresh, which keeps the user's place).
  const filterKey = `${line}|${status}|${q}`;
  const [shown, setShown] = useState({ key: filterKey, n: PAGE });
  if (shown.key !== filterKey) setShown({ key: filterKey, n: PAGE });
  const n = shown.key === filterKey ? shown.n : PAGE;
  const visible = useMemo(() => list.slice(0, n), [list, n]);
  const more = list.length > n;

  const header = (
    <>
      {/* Same placement as Missing: Status + Export beside the search bar. */}
      <div className="bal-sr">
        <label className="tk-search">
          <Svg inner={I.search} sw={2.2} />
          <input type="search" autoComplete="off" placeholder={g('search')} value={qInput} onChange={(e) => setQInput(e.target.value)} />
        </label>
        <div className="bal-tools">
          <div className={`dd${ddOpen ? ' open' : ''}`}>
            <button
              className={`dd-btn${status !== 'all' ? ' on' : ''}`}
              aria-haspopup="listbox"
              onClick={(e) => {
                e.stopPropagation();
                if (ddOpen) return closeDd();
                setDdOpen(true);
                pushLayer('dd', () => {
                  setDdOpen(false);
                  return true;
                });
              }}
            >
              <span>{status === 'all' ? g('status') : g(status)}</span>
              <Svg inner={I.chevDown} size={12} sw={2.4} />
            </button>
            <div className="dd-menu" role="listbox">
              {STATUSES.map((s) => (
                <button
                  key={s}
                  className={`dd-opt${status === s ? ' active' : ''}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setStatus(s);
                    closeDd();
                  }}
                >
                  {g(s)}
                </button>
              ))}
            </div>
          </div>
          <ExportButton items={matched} line={line} disabled={!data} />
        </div>
      </div>
      <div className="chip-row">
        <div className="chips">
          {(
            [
              ['all', 'all'],
              ['cashout', 'cashout'],
              ['send', 'sendMoney'],
            ] as const
          ).map(([k, key]) => (
            <button
              key={k}
              className={`chip${line === k ? ' active' : ''}`}
              onClick={(e) => {
                setLine(k);
                e.currentTarget.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
              }}
            >
              <span>{g(key)}</span>
            </button>
          ))}
        </div>
      </div>
    </>
  );

  return (
    <AgentShell tab="balance" title={g('balance')} headerExtra={header} onRefresh={reload}>
      <div className="summary">
        <div className="tiles">
          <div className="tile red">
            <span>{g('totalDisc')}</span>
            <b>{data ? fmt(data.summary[status][line].disc) : '–'}</b>
          </div>
          <div className="tile">
            <span>{g('companyBal')}</span>
            <b>{data ? fmt(data.summary[status][line].company) : '–'}</b>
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
