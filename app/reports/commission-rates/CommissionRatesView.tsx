'use client';

// REPORT → Commission Rates, both lines (Cashout at /reports/commission-rates,
// Send Money at /sendmoney/reports/commission-rates; paired in
// productRoutes.ts so the Cashout / Send Money pills switch between them).
// Page chrome copies Pending Balance (PageHeader containerless, same page
// width / fonts / table sizes); switcher row copies Balance / Agent Report.
//
// Tree: leader › group › shop (shop = shop code, one rate for
// all its wallets). Rates resolve client-side with the shared resolver
// (app/lib/commissionRates.ts) — the same one the server and, later, Agent
// Report use. Saving: RateEditPanel → POST /api/v2/commission-rates.
import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { Manrope, Space_Grotesk } from 'next/font/google';
import { ChevronDown, ChevronRight, Moon, Pencil, Search, Sun } from 'lucide-react';
import PageHeader from '@/app/components/PageHeader';
import PillTabs from '@/app/components/PillTabs';
import AccountMenu from '@/app/components/AccountMenu';
import ProductSwitchTabs from '@/app/components/ProductSwitchTabs';
import TableLoadingSpinner from '@/app/components/TableLoadingSpinner';
import ConnectionErrorState from '@/app/components/ConnectionErrorState';
import { useTheme } from '@/app/components/ThemeProvider';
import { classifyFetchError, assertAllOk, type ClassifiedError } from '@/app/lib/errors';
import { RateBook, WALLETS, fmtDay, fmtManilaLong, fmtManilaTime, fmtRate, resolveFrom, resolveTlRate, walletLabel } from '@/app/lib/commissionRates';
import type { CommissionRatesPage } from '@/app/lib/services/commissionRateService';
import RateEditPanel from './RateEditPanel';
import { nodePath, type Line, type RateNode } from './rateUi';

const manrope = Manrope({ subsets: ['latin'], variable: '--font-manrope', display: 'swap' });
const spaceGrotesk = Space_Grotesk({ subsets: ['latin'], variable: '--font-space-grotesk', display: 'swap' });

const DASH = '−';


function buildTree(data: CommissionRatesPage): RateNode[] {
  const leaders = data.roster.map<RateNode>((l) => {
    const groups = l.groups.map<RateNode>((g) => ({
      id: `G:${l.name}|${g.code}`,
      level: 'group',
      key: g.code,
      name: g.code,
      depth: 1,
      leader: l.name,
      group: g.code,
      shopCount: g.shops.length,
      children: g.shops.map((s) => ({ id: `S:${l.name}|${s}`, level: 'shop', key: s, name: s, depth: 2, leader: l.name, group: g.code, children: [], shopCount: 0 })),
    }));
    return { id: `L:${l.name}`, level: 'leader', key: l.name.toUpperCase(), name: l.name, depth: 0, leader: l.name, group: null, children: groups, shopCount: groups.reduce((n, g) => n + g.shopCount, 0) };
  });
  return leaders;
}

// Row figures for a node on `today`.
export function nodeView(book: RateBook, n: RateNode, today: string) {
  const path = nodePath(n);
  const agent = resolveFrom(book, n.level, path, today);
  // Per wallet: the rate that applies, and whether it's this row's own.
  const byWallet = WALLETS.map(({ code }) => {
    const r = resolveFrom(book, n.level, path, today, code);
    return { code, rate: r, own: !!r && r.level === n.level && r.key === n.key };
  });
  const own = book.ownAgent(n.level, n.key, today);
  const wallets = book.ownWallets(n.level, n.key, today);
  const tl = n.level === 'leader' ? resolveTlRate(book, n.key, today) : null;
  const rowToday = book.rowAt(n.level, n.key, today);
  // EFFECTIVE FROM: newest effective date among this row's own rates today.
  const effDates = [...(own || tl != null ? [rowToday!.effectiveFrom] : []), ...wallets.map((x) => x.row.effectiveFrom)];
  const eff = effDates.length ? effDates.sort().at(-1)! : null;
  // Nearest future-dated change on this row (any wallet).
  const next = [null, ...WALLETS.map((x) => x.code)].flatMap((w) => book.scheduled(n.level, n.key, today, w).map((r) => r.effectiveFrom)).sort()[0] ?? null;
  const scheduled = next != null;
  const hasAny = byWallet.some((w) => w.rate);
  const anyOwn = byWallet.some((w) => w.own);
  // Where an inherited row's rates come from (first wallet that has one).
  const from = !anyOwn ? (byWallet.find((w) => w.rate)?.rate?.level ?? null) : null;
  const last = book.lastSaved(n.level, n.key);
  return { agent, byWallet, own, wallets, tl, eff, next, scheduled, hasAny, anyOwn, from, last };
}


type Filter = 'all' | 'custom' | 'scheduled';
const FILTER_TABS: { key: Filter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'custom', label: 'Custom only' },
  { key: 'scheduled', label: 'Scheduled' },
];

const TH = 'sticky top-0 z-[2] whitespace-nowrap border-b border-[#E2E8F0] bg-[#FAFBFC] px-5 text-[10px] font-semibold uppercase tracking-[0.03em] text-muted-foreground dark:border-[#262B38] dark:bg-[#0E1119]';
// Second header row (wallet names) — pinned under the first.
const TH_SUB = 'sticky top-[26px] z-[2] whitespace-nowrap border-b border-[#E2E8F0] bg-[#FAFBFC] px-3 text-right text-[10px] font-semibold tracking-[0.02em] text-muted-foreground dark:border-[#262B38] dark:bg-[#0E1119]';
// Thin vertical divider between the name / Deposit / Withdrawal / TL groups.
const DIV_L = 'border-l border-[#E2E8F0] dark:border-[#262B38]';
const DIV_R = 'border-r border-[#E2E8F0] dark:border-[#262B38]';
const WALLET_DOT: Record<string, string> = { BK: '#E2136E', NG: '#EC6A1C', RK: '#8C3494', UP: '#0B63CE' };


export default function CommissionRatesView({ line }: { line: Line }) {
  const { theme, toggleTheme } = useTheme();
  const [data, setData] = useState<CommissionRatesPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [spinning, setSpinning] = useState(false);
  const [error, setError] = useState<ClassifiedError | null>(null);
  const [stagger, setStagger] = useState(false); // row fade-in on first mount + manual Refresh only
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  // One leader open at a time (opening another closes the first); groups
  // inside it open freely.
  const [openLeader, setOpenLeader] = useState<string | null>(null);
  const [exp, setExp] = useState<Set<string>>(() => new Set());
  // While searching / filtering: own leader + group state, reset on every
  // change. undefined = automatic (the first leader with a hit opens).
  const [activeLeader, setActiveLeader] = useState<string | null | undefined>(undefined);
  const [overrides, setOverrides] = useState<Map<string, boolean>>(() => new Map());
  const [selId, setSelId] = useState<string | null>(null);

  // full = first open / Refresh (blank body + spinner + stagger); otherwise a
  // quiet reload after a save.
  const load = async (full: boolean) => {
    if (full) {
      setLoading(true);
      setSpinning(true);
      setError(null);
      setStagger(false);
    }
    const started = Date.now();
    try {
      const res = await fetch(`/api/v2/commission-rates?product=${line}&t=${Date.now()}`);
      await assertAllOk([res]);
      const json: CommissionRatesPage = await res.json();
      const wait = full ? Math.max(0, 600 - (Date.now() - started)) : 0;
      setTimeout(() => {
        setData(json);
        if (full) {
          setLoading(false);
          setSpinning(false);
          setStagger(true);
        }
      }, wait);
    } catch (err) {
      setError(classifyFetchError(err instanceof Error ? err.message : String(err)));
      setLoading(false);
      setSpinning(false);
    }
  };

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on open, same as every fetching page (no auto-refresh)
    load(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per line
  }, [line]);

  // The cascade only plays for the rows rendered by that load; rows opened
  // later (expand, search) appear instantly.
  useEffect(() => {
    if (!stagger) return;
    const t = setTimeout(() => setStagger(false), 800);
    return () => clearTimeout(t);
  }, [stagger]);

  const tree = useMemo(() => (data ? buildTree(data) : []), [data]);
  const book = useMemo(() => new RateBook(data?.rows ?? []), [data]);
  const today = data?.today ?? '';
  const query = q.trim().toLowerCase();
  const active = !!query || filter !== 'all';

  // Searching / filtering keeps its own expand state, reset on every change.
  const changeQuery = (v: string) => {
    setQ(v);
    setOverrides(new Map());
    setActiveLeader(undefined);
  };
  const changeFilter = (f: Filter) => {
    setFilter(f);
    setOverrides(new Map());
    setActiveLeader(undefined);
  };

  const filterOk = (n: RateNode): boolean => {
    if (filter === 'all') return true;
    const v = nodeView(book, n, today);
    if (filter === 'custom') return !!v.own || v.wallets.length > 0 || v.tl != null;
    return v.scheduled;
  };

  type Row = { node: RateNode; open: boolean };
  const rows = useMemo(() => {
    const out: Row[] = [];
    if (!data) return out;
    // While searching / filtering: a node shows when it matches (a search hit
    // on an ancestor's name counts — its whole subtree shows, the filter
    // still applies) or something below it shows. Parents of a node that
    // matched on its OWN name / filter open by themselves; a matched
    // leader's subtree stays collapsible.
    const marks = new Map<string, { visible: boolean; forceOpen: boolean }>();
    const mark = (n: RateNode, ancestorNameHit: boolean): { visible: boolean; hit: boolean } => {
      const nameHit = !!query && n.name.toLowerCase().includes(query);
      const ok = filterOk(n);
      const matches = (!query || nameHit || ancestorNameHit) && ok;
      const ownHit = active && (query ? nameHit : true) && ok;
      let childVisible = false;
      let hitBelow = false;
      for (const c of n.children) {
        const m = mark(c, ancestorNameHit || nameHit);
        childVisible ||= m.visible;
        hitBelow ||= m.hit;
      }
      const visible = !active || matches || childVisible;
      marks.set(n.id, { visible, forceOpen: hitBelow });
      return { visible, hit: ownHit || hitBelow };
    };
    for (const n of tree) mark(n, false);

    const autoLeader = tree.find((n) => n.level === 'leader' && marks.get(n.id)!.visible && marks.get(n.id)!.forceOpen)?.id ?? null;
    const leaderOpen = (id: string) => (active ? (activeLeader === undefined ? autoLeader : activeLeader) : openLeader) === id;

    const emit = (n: RateNode) => {
      const m = marks.get(n.id)!;
      if (!m.visible) return;
      const open =
        n.children.length > 0 && (n.level === 'leader' ? leaderOpen(n.id) : active ? (overrides.get(n.id) ?? m.forceOpen) : exp.has(n.id));
      out.push({ node: n, open });
      if (open) n.children.forEach(emit);
    };
    tree.forEach(emit);
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- filterOk reads book/today/filter, all listed
  }, [data, tree, book, today, query, filter, active, exp, overrides, openLeader, activeLeader]);

  const toggle = (n: RateNode, open: boolean) => {
    if (n.level === 'leader') {
      if (active) setActiveLeader(open ? null : n.id);
      else setOpenLeader(open ? null : n.id);
    } else if (active) setOverrides((m) => new Map(m).set(n.id, !open));
    else
      setExp((s) => {
        const next = new Set(s);
        if (open) next.delete(n.id);
        else next.add(n.id);
        return next;
      });
  };

  const findNode = (id: string | null): RateNode | null => {
    if (!id) return null;
    for (const l of tree) {
      if (l.id === id) return l;
      for (const g of l.children) {
        if (g.id === id) return g;
        for (const s of g.children) if (s.id === id) return s;
      }
    }
    return null;
  };
  const selected = findNode(selId);

  return (
    <div
      className={`dd-page h-screen w-full flex flex-col overflow-hidden bg-[#F7F8FA] text-[#1a1a1a] transition-colors duration-300 dark:bg-[#0A0C11] dark:text-white ${manrope.variable} ${spaceGrotesk.variable}`}
    >
      <style>{`
        .dd-page :where(h1, h2, h3, p, span, td, th) { line-height: normal; }
        .dd-page {
          --ink-0: #F7F8FA; --ink-1: #FFFFFF; --ink-2: #F1F2F5; --hair: #DDE0E7;
          font-family: var(--font-manrope), ui-sans-serif, system-ui, sans-serif;
        }
        .dark .dd-page { --ink-0: #0A0C11; --ink-1: #12151D; --ink-2: #1A1E29; --hair: #262B38; }
        .dd-page .tabular-nums { font-family: var(--font-space-grotesk), ui-monospace, monospace; }
        main:has(.dd-page) { background: #F7F8FA; }
        .dark main:has(.dd-page) { background: #0A0C11; }
        .cr-pills > div { margin-bottom: 0; }
      `}</style>
      <main className="flex flex-1 flex-col overflow-hidden px-4 pb-6 md:px-[28px] md:pb-8">
        <div className="mx-auto flex w-full max-w-[1400px] flex-1 flex-col min-h-0 pt-4">
          <PageHeader
            title="Commission Rates"
            containerless
            stickyOffset={16}
            actions={
              <>
                <button
                  onClick={() => load(true)}
                  disabled={spinning}
                  aria-label="Refresh"
                  title="Refresh"
                  className="flex h-[22px] w-[22px] items-center justify-center rounded-md border border-[#DEE1E8] bg-[#F1F2F5] text-[#6B7280] hover:border-[var(--ui-accent)] hover:text-[var(--ui-accent)] disabled:opacity-50 dark:border-[#262B38] dark:bg-[#1A1E29] dark:text-[#9198AC]"
                >
                  <svg viewBox="0 0 16 16" width="11" height="11" fill="none" className={spinning ? 'animate-spin' : ''} style={{ color: spinning ? 'var(--ui-accent)' : undefined }}>
                    <path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                    <path d="M13.5 2.3V6h-3.7" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
                <button
                  onClick={toggleTheme}
                  aria-label="Toggle light and dark mode"
                  title="Toggle light and dark mode"
                  className="flex h-[22px] w-[22px] items-center justify-center rounded-md border border-[#DEE1E8] bg-[#F1F2F5] text-[#6B7280] hover:border-[var(--ui-accent)] hover:text-[var(--ui-accent)] dark:border-[#262B38] dark:bg-[#1A1E29] dark:text-[#9198AC]"
                >
                  {theme === 'dark' ? <Sun size={11} /> : <Moon size={11} />}
                </button>
                <AccountMenu compact />
              </>
            }
          />

          {/* Switcher row — same pills + spot as Balance; Last update on the right. */}
          <div className="-mt-[7px] mb-4 flex items-center justify-between gap-2">
            <ProductSwitchTabs variant="pills" />
            {data?.lastUpdate && (
              <span className="hidden text-[10.5px] text-muted-foreground sm:inline">
                Last update: <span className="font-[500]! tabular-nums">{fmtManilaLong(data.lastUpdate)}</span>
              </span>
            )}
          </div>

          {error ? (
            <ConnectionErrorState error={error} onRetry={() => load(true)} />
          ) : (
            <div className="flex min-h-0 flex-1 flex-col gap-5">
              {/* Toolbar */}
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-4">
                <div className="flex flex-wrap items-center gap-6">
                  <div className="flex h-8 w-[280px] shrink-0 items-center gap-[6px] rounded-full border border-[#E5E7EB] bg-white px-[13px] transition-colors focus-within:border-[var(--ui-accent)] focus-within:ring-2 focus-within:ring-[var(--ui-accent)]/20 dark:border-[#262B38] dark:bg-[#12151D]">
                    <Search size={13} className="shrink-0 text-[#475569] dark:text-[#9CA3AF]" />
                    <input
                      value={q}
                      onChange={(e) => changeQuery(e.target.value)}
                      aria-label="Search leader, group or shop"
                      className="flex-1 bg-transparent text-[11px] font-normal text-[#111827] placeholder:text-[#94A3B8] outline-none border-none dark:text-[#E5E7EB]"
                      placeholder="Search leader, group or shop"
                    />
                  </div>
                  <div className="cr-pills">
                    <PillTabs tabs={FILTER_TABS} active={filter} onSelect={changeFilter} />
                  </div>
                </div>
              </div>

              <div className="flex min-h-0 flex-1">
                <div className="relative min-h-0 min-w-0 flex-1 overflow-auto rounded-[10px] border border-[#DEE1E8] bg-white dark:border-[#262B38] dark:bg-[#12151D]">
                  {loading && <TableLoadingSpinner overlay />}
                  <table className="w-full min-w-[1320px] table-fixed border-separate border-spacing-0 text-xs">
                    <colgroup>
                      <col style={{ width: '20%' }} />
                      {[...WALLETS, ...WALLETS].map((w, i) => (
                        <col key={`${w.code}${i}`} style={{ width: '5.5%' }} />
                      ))}
                      <col style={{ width: '6.5%' }} />
                      <col style={{ width: '13%' }} />
                      <col style={{ width: '11.5%' }} />
                      <col style={{ width: '5%' }} />
                    </colgroup>
                    {/* Two header rows: Deposit Comm. / Withdrawal Comm. over
                        their 4 wallets (same layout as the commission sheet).
                        The name column is also pinned left on horizontal scroll. */}
                    <thead>
                      <tr className="h-[26px]">
                        <th rowSpan={2} className={`${TH} ${DIV_R} left-0 text-left`} style={{ zIndex: 4 }}>
                          Leader / Group / Shop
                        </th>
                        <th colSpan={4} className={`${TH} text-center`}>Deposit Comm.</th>
                        <th colSpan={4} className={`${TH} ${DIV_L} text-center`}>Withdrawal Comm.</th>
                        <th rowSpan={2} className={`${TH} ${DIV_L} text-right`}>TL Comm.</th>
                        <th rowSpan={2} className={`${TH} text-left`}>Effective From</th>
                        <th rowSpan={2} className={`${TH} text-left`}>Last Change</th>
                        <th rowSpan={2} className={TH} aria-label="Edit" />
                      </tr>
                      <tr className="h-[26px]">
                        {[...WALLETS, ...WALLETS].map((w, i) => (
                          <th key={`${w.code}${i}`} className={`${TH_SUB} ${i === 4 ? DIV_L : ''}`}>
                            <span className="inline-flex items-center gap-1.5">
                              <span className="h-[6px] w-[6px] shrink-0 rounded-full" style={{ background: WALLET_DOT[w.code] }} aria-hidden="true" />
                              {w.label}
                            </span>
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {!loading &&
                        rows.map(({ node: n, open }, i) => (
                          <TreeRow
                            key={n.id}
                            node={n}
                            open={open}
                            view={nodeView(book, n, today)}
                            selected={n.id === selId}
                            onToggle={() => toggle(n, open)}
                            onEdit={() => setSelId(n.id)}
                            style={stagger ? ({ '--stagger-delay': `${Math.min(i, 12) * 30}ms` } as CSSProperties) : undefined}
                            stagger={stagger}
                          />
                        ))}
                      {!loading && data && rows.length === 0 && (
                        <tr>
                          <td colSpan={13} className="px-5 py-10 text-center text-muted-foreground">
                            No leader, group or shop matches this search.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>

                {selected && data && (
                  <RateEditPanel
                    key={selected.id}
                    line={line}
                    node={selected}
                    book={book}
                    today={today}
                    onClose={() => setSelId(null)}
                    onSaved={() => load(false)}
                    fontClassName={`${manrope.variable} ${spaceGrotesk.variable}`}
                  />
                )}
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}

function TreeRow({
  node: n,
  open,
  view,
  selected,
  onToggle,
  onEdit,
  style,
  stagger,
}: {
  node: RateNode;
  open: boolean;
  view: ReturnType<typeof nodeView>;
  selected: boolean;
  onToggle: () => void;
  onEdit: () => void;
  style?: CSSProperties;
  stagger: boolean;
}) {
  const isLeader = n.level === 'leader';
  const cell = 'whitespace-nowrap px-5 py-2';
  // Row tint: expanded leader / child rows / plain leader. Solid colors, so
  // the pinned name cell (which needs its own background) matches the row.
  const tint = isLeader
    ? open
      ? 'bg-[#F8F8FF] dark:bg-[#151A28]'
      : 'bg-white dark:bg-[#12151D]'
    : 'bg-[#FCFCFD] dark:bg-[#14171F]';
  const hover = 'group-hover:bg-[#FAFAFF] dark:group-hover:bg-[#171B27]';
  const muted = <span className="text-muted-foreground">{DASH}</span>;

  // Effective from: own rate in force → date + Active; only a future change →
  // date + Scheduled; inherited child row → "Inherits leader / group".
  let effective: React.ReactNode = muted;
  if (view.eff) {
    effective = (
      <span className="inline-flex items-center gap-2">
        <span className="tabular-nums text-foreground">{fmtDay(view.eff)}</span>
        <span className="rounded-md bg-[#F1F2F5] px-1.5 py-[1px] text-[10px] font-semibold text-[#4B5563] dark:bg-[#1F2433] dark:text-[#9198AC]">Active</span>
      </span>
    );
  } else if (view.next) {
    effective = (
      <span className="inline-flex items-center gap-2">
        <span className="tabular-nums text-foreground">{fmtDay(view.next)}</span>
        <span className="rounded-md bg-[#FFF1E2] px-1.5 py-[1px] text-[10px] font-semibold text-[#9A4A00] dark:bg-[#3A2410] dark:text-[#F5B97A]">Scheduled</span>
      </span>
    );
  } else if (!isLeader && view.from) {
    effective = <span className="text-[11px] italic text-muted-foreground">Inherits {view.from}</span>;
  }

  return (
    <tr className={`group ${stagger ? 'dt-row-stagger-in' : ''} ${tint} hover:bg-[#FAFAFF] dark:hover:bg-[#171B27]`} style={style}>
      {/* Name — pinned left on horizontal scroll. */}
      <td
        className={`sticky left-0 z-[1] overflow-hidden border-b border-[#ECEFF3] dark:border-[#1A1E29] ${DIV_R} ${cell} ${tint} ${hover} ${selected ? 'shadow-[inset_3px_0_0_var(--ui-accent)]' : ''}`}
        style={{ paddingLeft: 16 + n.depth * 22 }}
      >
        <div className="flex items-center gap-1.5">
          {n.children.length > 0 ? (
            <button type="button" onClick={onToggle} aria-expanded={open} aria-label={`${open ? 'Collapse' : 'Expand'} ${n.name}`} className="shrink-0 rounded text-muted-foreground hover:text-foreground">
              {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            </button>
          ) : (
            <span className="w-[14px] shrink-0" />
          )}
          {!isLeader && (
            <span className="shrink-0 rounded-[4px] bg-[#F1F2F5] px-1.5 py-[1px] text-[9.5px] font-semibold uppercase tracking-[0.04em] text-[#6B7280] dark:bg-[#1F2433] dark:text-[#9198AC]">
              {n.level}
            </span>
          )}
          <span className={`truncate text-foreground ${isLeader ? 'font-bold' : 'font-medium'}`} title={n.name}>
            {n.name}
          </span>
          {isLeader && <span className="shrink-0 text-[10.5px] text-muted-foreground">{n.shopCount} shop{n.shopCount === 1 ? '' : 's'}</span>}
          {!isLeader && view.anyOwn && (
            <span className="shrink-0 rounded-md bg-[#EEEDFC] px-1.5 py-[1px] text-[10px] font-semibold text-[#3D39B0] dark:bg-[#23215A] dark:text-[#B9B6F5]">Custom</span>
          )}
        </div>
      </td>

      {/* Deposit Comm. then Withdrawal Comm., one column per wallet — or one
          dashed "No rates set" box when nothing applies to this row. */}
      {view.hasAny ? (
        (['dp', 'wd'] as const).flatMap((k) =>
          view.byWallet.map((w, i) => {
            const custom = !isLeader && w.own;
            return (
              <td
                key={`${k}${w.code}`}
                title={w.rate && !w.own ? `Follows ${w.rate.key}${w.rate.wallet ? ` (${walletLabel(w.rate.wallet)})` : ''}` : undefined}
                className={`whitespace-nowrap border-b border-[#ECEFF3] px-3 py-2 text-right font-semibold tabular-nums dark:border-[#1A1E29] ${k === 'wd' && i === 0 ? DIV_L : ''} ${
                  w.own ? 'text-foreground' : 'text-muted-foreground'
                }`}
              >
                {custom ? (
                  <span className="rounded-md bg-[#EEEDFC] px-1.5 py-0.5 text-[#3D39B0] dark:bg-[#23215A] dark:text-[#B9B6F5]">{fmtRate(w.rate?.[k])}</span>
                ) : (
                  fmtRate(w.rate?.[k])
                )}
              </td>
            );
          })
        )
      ) : (
        <td colSpan={8} className="border-b border-[#ECEFF3] px-3 py-1.5 dark:border-[#1A1E29]">
          <div className="flex items-center justify-center gap-3 rounded-[8px] border border-dashed border-[#D5D9E2] py-1.5 text-[11.5px] text-muted-foreground dark:border-[#33394F]">
            <span>{isLeader && view.tl != null ? 'No DP / WD rates yet' : 'No rates set'}</span>
          </div>
        </td>
      )}

      <td className={`border-b border-[#ECEFF3] dark:border-[#1A1E29] ${DIV_L} ${cell} text-right font-semibold tabular-nums`}>
        {isLeader && view.tl != null ? <span className="text-foreground">{fmtRate(view.tl)}</span> : muted}
      </td>
      <td className={`overflow-hidden border-b border-[#ECEFF3] dark:border-[#1A1E29] ${cell}`}>{effective}</td>
      <td className={`overflow-hidden border-b border-[#ECEFF3] dark:border-[#1A1E29] ${cell}`}>
        {view.last ? (
          <div className="flex flex-col leading-tight">
            <span className="truncate font-semibold text-foreground">{view.last.createdBy}</span>
            <span className="text-[10.5px] tabular-nums text-muted-foreground">
              {new Date(view.last.createdAt).toLocaleDateString('en-US', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric' })} · {fmtManilaTime(view.last.createdAt)}
            </span>
          </div>
        ) : (
          muted
        )}
      </td>
      <td className={`border-b border-[#ECEFF3] px-3 py-1.5 text-center dark:border-[#1A1E29]`}>
        <button
          type="button"
          onClick={onEdit}
          aria-label={`Edit rates for ${n.name}`}
          title="Edit rates"
          className="inline-flex h-[34px] w-[34px] items-center justify-center rounded-[8px] border border-[#DEE1E8] bg-white text-muted-foreground transition-colors hover:border-[var(--ui-accent)] hover:text-[var(--ui-accent)] dark:border-[#262B38] dark:bg-[#12151D]"
        >
          <Pencil size={14} />
        </button>
      </td>
    </tr>
  );
}
