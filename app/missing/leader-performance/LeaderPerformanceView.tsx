'use client';

// Leader Performance: one row per leader graded by the No Response share of
// the Missing / Video cases posted to them (rules: app/lib/leaderPerformance.ts).
// Export = Excel (Stagnant template), see app/lib/leaderPerformanceExport.ts.
// Loads once on open and on the header Refresh (no auto-refresh); switching
// period / grade / search works on the loaded data. Loading = the app's own
// KPI shimmer + table spinner, rows fade in (dt-row-stagger-in).
import { Fragment, useEffect, useMemo, useState } from 'react';
import { ChevronRight, Download, Loader2 } from 'lucide-react';
import KpiCard, { KpiRow } from '@/app/components/KpiCard';
import { CountChips, EXPORT_BUTTON_CLASS, PillSelect, SearchPill, TABLE_WRAPPER_CLASS, TIX_TD_CLASS as TD_CLASS, TIX_TH_CLASS as TH_CLASS, TIX_TR_CLASS as TR_CLASS } from '@/app/components/ListToolbar';
import TableLoadingSpinner from '@/app/components/TableLoadingSpinner';
import ConnectionErrorState from '@/app/components/ConnectionErrorState';
import { classifyFetchError } from '@/app/lib/errors';
import {
  GRADES,
  OVERALL,
  SHOP_RANK_LABEL,
  filterRows,
  fmtScore,
  gradeCounts,
  leaderPerformanceExport,
  leaderRows,
  monthLabel,
  pendingOf,
  periodLabel,
  totalOf,
  type CaseCounts,
  type Grade,
  type LeaderPerformanceData,
  type Period,
  type ShopRank,
} from '@/app/lib/leaderPerformance';

type Loaded = { key: number; data: LeaderPerformanceData | null; error: unknown };

const GRADE_TONE: Record<Grade, { pill: string; dot: string }> = {
  Excellent: { pill: 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-300', dot: 'bg-emerald-500' },
  Good: { pill: 'border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-900/50 dark:bg-blue-950/40 dark:text-blue-300', dot: 'bg-blue-500' },
  Fair: { pill: 'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-300', dot: 'bg-amber-500' },
  Poor: { pill: 'border-orange-200 bg-orange-50 text-orange-700 dark:border-orange-900/50 dark:bg-orange-950/40 dark:text-orange-300', dot: 'bg-orange-500' },
  'Very Poor': { pill: 'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/40 dark:text-rose-300', dot: 'bg-rose-500' },
};
const LEGEND: [Grade, string][] = [
  ['Excellent', 'Excellent 90–100%'],
  ['Good', 'Good 80–89%'],
  ['Fair', 'Fair 70–79%'],
  ['Poor', 'Poor 60–69%'],
  ['Very Poor', 'Very Poor <60%'],
];
const HEADERS = ['Missing', 'Video Case', 'Received', 'Not Received', 'No Response', 'Total', 'Pending', 'Score', 'Status'];
const num = (n: number) => n.toLocaleString('en-US');
const NUM_TD = `${TD_CLASS} whitespace-nowrap text-right tabular-nums text-foreground`;

function GradePill({ grade }: { grade: Grade }) {
  const t = GRADE_TONE[grade];
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium ${t.pill}`}>
      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${t.dot}`} aria-hidden />
      {grade}
    </span>
  );
}

function CountCells({ c }: { c: CaseCounts }) {
  return (
    <>
      <td className={NUM_TD}>{num(c.missing)}</td>
      <td className={NUM_TD}>{num(c.video)}</td>
      <td className={NUM_TD}>{num(c.received)}</td>
      <td className={NUM_TD}>{num(c.notReceived)}</td>
      <td className={NUM_TD}>{num(c.noResponse)}</td>
      <td className={`${NUM_TD} font-semibold`}>{num(totalOf(c))}</td>
      <td className={NUM_TD}>{num(pendingOf(c))}</td>
    </>
  );
}

export default function LeaderPerformanceView({ refreshKey }: { refreshKey: number }) {
  const [retry, setRetry] = useState(0);
  const key = refreshKey * 1000 + retry;
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  useEffect(() => {
    const ctrl = new AbortController();
    fetch('/api/missing-cases/leader-performance', { cache: 'no-store', signal: ctrl.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((data: LeaderPerformanceData) => setLoaded({ key, data, error: null }))
      .catch((err) => {
        if (!ctrl.signal.aborted) setLoaded({ key, data: null, error: err });
      });
    return () => ctrl.abort();
  }, [key]);

  const current = loaded && loaded.key === key ? loaded : null;
  const data = current?.data ?? null;
  const loading = !current;

  // '' = this month (default every time the page opens).
  const [periodSel, setPeriodSel] = useState<Period | ''>('');
  const period: Period = periodSel || data?.currentMonth || '';
  const overall = period === OVERALL;
  const [grade, setGrade] = useState<Grade | 'All'>('All');
  const [search, setSearch] = useState('');
  const [openLeader, setOpenLeader] = useState<string | null>(null);
  const [shopRank, setShopRank] = useState<ShopRank>('total');

  const rows = useMemo(() => (data && period ? leaderRows(data, period) : []), [data, period]);
  const counts = useMemo(() => gradeCounts(rows), [rows]);
  const shown = useMemo(() => filterRows(rows, grade, search), [rows, grade, search]);
  const pendingMissing = rows.reduce((a, r) => a + r.counts.pendingMissing, 0);
  const pendingVideo = rows.reduce((a, r) => a + r.counts.pendingVideo, 0);

  function changePeriod(p: Period) {
    setPeriodSel(p);
    setOpenLeader(null);
  }

  // Excel, Stagnant template: each leader with what opens under it on screen.
  const [exporting, setExporting] = useState(false);
  async function exportXlsx() {
    if (!data || !period || exporting) return;
    setExporting(true);
    try {
      const { downloadLeaderPerformanceExport } = await import('@/app/lib/leaderPerformanceExport');
      await downloadLeaderPerformanceExport(leaderPerformanceExport(data, shown, period, shopRank));
    } finally {
      setExporting(false);
    }
  }

  const periodOptions: [Period, string][] = data ? [...data.months.map((m): [Period, string] => [m, periodLabel(m, data.currentMonth)]), [OVERALL, 'Overall average']] : [];

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <KpiRow>
        <KpiCard loading={loading} label="Pending Missing" value={num(pendingMissing)} sub="Still pending" />
        <KpiCard loading={loading} label="Pending Video Case" value={num(pendingVideo)} sub="Still pending" />
        <KpiCard loading={loading} label="Excellent" value={num(counts.Excellent)} sub="90–100%" />
        <KpiCard loading={loading} label="Good" value={num(counts.Good)} sub="80–89%" />
        {/* Everything below the 80% target in one red card (keeps 5 cards on one row). */}
        <KpiCard
          loading={loading}
          tone="danger"
          label="Fair / Poor / Very Poor"
          value={num(counts.Fair + counts.Poor + counts['Very Poor'])}
          sub={`Fair ${num(counts.Fair)} · Poor ${num(counts.Poor)} · Very Poor ${num(counts['Very Poor'])}`}
        />
      </KpiRow>

      <div className="flex shrink-0 items-center gap-2 overflow-x-auto">
        {loading ? (
          <div className="dt-skeleton h-8 w-[200px] shrink-0 rounded-full" />
        ) : (
          <PillSelect label="Period" value={period} onChange={changePeriod} options={periodOptions} />
        )}
        {/* How the shops under an opened leader are ranked; month view only (Overall lists months). */}
        {!loading && !overall && (
          <PillSelect
            label="Top 10 shops"
            value={shopRank}
            onChange={setShopRank}
            options={(Object.keys(SHOP_RANK_LABEL) as ShopRank[]).map((k): [ShopRank, string] => [k, SHOP_RANK_LABEL[k]])}
          />
        )}
        <SearchPill value={search} onChange={setSearch} loading={loading} placeholder="Search leader" />
        <CountChips
          active={grade}
          onSelect={setGrade}
          chips={[
            { key: 'All' as const, label: 'All', count: loading ? null : rows.length },
            ...GRADES.map((g) => ({ key: g, label: g, count: loading ? null : counts[g], dot: GRADE_TONE[g].dot })),
          ]}
        />
        <button type="button" onClick={exportXlsx} disabled={loading || exporting || !shown.length} aria-label="Export to Excel" title="Export" className={`${EXPORT_BUTTON_CLASS} ml-auto`}>
          {exporting ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />}
          <span className="hidden xl:inline">Export</span>
        </button>
      </div>

      <div className={TABLE_WRAPPER_CLASS}>
        {loading && <TableLoadingSpinner overlay />}
        {current?.error ? (
          <div className="p-6">
            <ConnectionErrorState error={classifyFetchError(current.error instanceof Error ? current.error.message : String(current.error))} onRetry={() => setRetry((r) => r + 1)} />
          </div>
        ) : (
          <table className="w-full min-w-[1100px] table-fixed border-separate border-spacing-0 text-xs">
            {/* Fixed widths so opening a leader (longer shop names) never shifts the columns. */}
            <colgroup>
              <col style={{ width: '19%' }} />
              {HEADERS.map((h) => (
                <col key={h} style={{ width: h === 'Status' ? '10%' : `${71 / (HEADERS.length - 1)}%` }} />
              ))}
            </colgroup>
            <thead>
              <tr className="h-[38px]">
                <th className={`${TH_CLASS} whitespace-nowrap text-left`}>{overall ? 'Leader / Month' : 'Leader'}</th>
                {HEADERS.map((h) => (
                  <th key={h} className={`${TH_CLASS} whitespace-nowrap text-right`}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {current && shown.length === 0 && (
                <tr>
                  <td colSpan={HEADERS.length + 1} className="px-5 py-12 text-center text-[12px] text-muted-foreground">
                    {rows.length ? 'No leaders match.' : 'No cases in this period.'}
                  </td>
                </tr>
              )}
              {shown.map((r) => {
                const open = openLeader === r.leader;
                const shops = !overall && data ? data.topShops[r.leader]?.[period]?.[shopRank] ?? [] : [];
                return (
                  <Fragment key={r.leader}>
                    <tr
                      className={`${TR_CLASS} cursor-pointer ${open ? 'bg-muted/30' : 'hover:bg-muted/30'}`}
                      onClick={() => setOpenLeader(open ? null : r.leader)}
                      aria-expanded={open}
                    >
                      <td className={`${TD_CLASS} whitespace-nowrap`}>
                        <span className="flex items-center gap-2 font-semibold text-foreground">
                          <ChevronRight size={13} className={`shrink-0 text-muted-foreground transition-transform duration-150 ${open ? 'rotate-90' : ''}`} />
                          {r.leader}
                        </span>
                      </td>
                      <CountCells c={r.counts} />
                      <td className={`${NUM_TD} font-semibold`}>{fmtScore(r.score)}</td>
                      <td className={`${TD_CLASS} whitespace-nowrap text-right`}>
                        <GradePill grade={r.grade} />
                      </td>
                    </tr>
                    {open && !overall && shops.length === 0 && (
                      <tr className={`${TR_CLASS} bg-[#FAFBFC] dark:bg-[#0E1119]`}>
                        <td colSpan={HEADERS.length + 1} className={`${TD_CLASS} pl-[42px] text-[11px] text-muted-foreground`}>
                          No shop with a pending case right now.
                        </td>
                      </tr>
                    )}
                    {open &&
                      !overall &&
                      shops.map((s, i) => (
                        <tr key={s.shop} className={`${TR_CLASS} bg-[#FAFBFC] dark:bg-[#0E1119]`}>
                          <td className={`${TD_CLASS} whitespace-nowrap pl-[42px] text-foreground`}>
                            <span className="text-muted-foreground tabular-nums">{i + 1}.</span> <span className="font-medium">{s.shop}</span>
                          </td>
                          <CountCells c={s} />
                          <td className={TD_CLASS} />
                          <td className={TD_CLASS} />
                        </tr>
                      ))}
                    {open &&
                      overall &&
                      r.months.map((m) => (
                        <tr key={m.month} className={`${TR_CLASS} bg-[#FAFBFC] dark:bg-[#0E1119]`}>
                          <td className={`${TD_CLASS} whitespace-nowrap pl-[42px] text-muted-foreground`}>{monthLabel(m.month)}</td>
                          <CountCells c={m.counts} />
                          <td className={`${NUM_TD} font-semibold`}>{fmtScore(m.score)}</td>
                          <td className={`${TD_CLASS} whitespace-nowrap text-right`}>
                            <GradePill grade={m.grade} />
                          </td>
                        </tr>
                      ))}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
        <span>{loading ? ' ' : `Showing ${num(shown.length)} of ${num(rows.length)} leader${rows.length === 1 ? '' : 's'}`}</span>
        <div className="flex flex-wrap items-center gap-3.5">
          {LEGEND.map(([g, label]) => (
            <span key={g} className="inline-flex items-center gap-1.5">
              <span className={`h-1.5 w-1.5 rounded-full ${GRADE_TONE[g].dot}`} aria-hidden />
              {label}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
