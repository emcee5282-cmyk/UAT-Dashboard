'use client';

// Staff → Missing: every case the sender system posted through the API, all
// leaders, newest first. Only 30 rows load at first; the next 30 load when
// the list end scrolls into view (GET /api/missing-cases?before_id=…), so a
// long history never loads in one go. Loads on open, on a filter / search
// change and on the header Refresh — no auto-refresh.
// Slip / video: tap "View" → pop-up that loads the file straight from its link
// (never stored on our server), with the case details beside it.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Download, ExternalLink, Image as ImageIcon, Loader2, Play, X } from 'lucide-react';
import { EXPORT_BUTTON_CLASS, SearchPill, TIX_TD_CLASS as TD_CLASS, TIX_TH_CLASS as TH_CLASS, TIX_TR_CLASS as TR_CLASS } from '@/app/components/ListToolbar';
import TableLoadingSpinner from '@/app/components/TableLoadingSpinner';
import ConnectionErrorState from '@/app/components/ConnectionErrorState';
import { classifyFetchError } from '@/app/lib/errors';
import type { StaffMissingCase } from '@/app/api/missing-cases/route';
import { MISSING_WALLET_LABEL, MISSING_WALLET_TYPES, missingWalletLabel } from '@/app/lib/missingCases';

const PAGE = 30;
type Status = StaffMissingCase['status'];
type Counts = Record<Status | 'all', number>;
type Filters = { status: Status | 'all'; method: string; kind: string; wallet: string; q: string };
type List = { key: string; cases: StaffMissingCase[]; hasMore: boolean; counts: Counts | null; error: unknown };

const STATUS_TABS: [Status | 'all', string][] = [
  ['all', 'All'],
  ['pending', 'Pending'],
  ['nr', 'No Response'],
  ['received', 'Received'],
  ['not_received', 'Not Received'],
];
const STATUS_LABEL: Record<Status, string> = { pending: 'Pending', nr: 'No Response', received: 'Received', not_received: 'Not Received' };
const STATUS_TONE: Record<Status, string> = {
  pending: 'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-300',
  nr: 'border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800/40 dark:text-slate-300',
  received: 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-300',
  not_received: 'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/40 dark:text-rose-300',
};
// Slip column stays pinned at the right edge, so View / Play is visible without scrolling sideways.
const STICKY_RIGHT = 'sticky right-0 shadow-[-8px_0_8px_-8px_rgba(15,23,42,0.12)]';
const ACCENT_SOFT_BG = 'bg-[color-mix(in_srgb,var(--ui-accent)_10%,transparent)]';
const FILTER_SELECT_CLASS =
  'h-8 shrink-0 appearance-none rounded-full border border-[#E5E7EB] bg-white pl-[13px] pr-8 text-[11px] text-[#111827] outline-none transition-colors focus:border-[var(--ui-accent)] focus:ring-2 focus:ring-[var(--ui-accent)]/20 dark:border-[#262B38] dark:bg-[#12151D] dark:text-[#E5E7EB]';

// Times are shown in Bangladesh time (GMT+6), like the agent app and the export.
const BDT = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Dhaka', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
const when = (iso: string | null) => (iso ? BDT.format(new Date(iso)).replace(',', ' ·') : '−');
const num = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 2 });
const methodLabel = (m: StaffMissingCase['method']) => (m === 'cashout' ? 'Cashout' : 'Send Money');
// Export: full date with year, Bangladesh time.
const BDT_FULL = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Dhaka', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true });
const whenFull = (iso: string | null) => (iso ? BDT_FULL.format(new Date(iso)).replace(',', ' ·') : '−');
const dash = (s: string) => s || '−';

// Export = every case matching the current status / method / type / wallet /
// search (not only the rows loaded so far), newest first like the table.
async function exportCases(f: Filters) {
  const url = query(f).replace(/limit=\d+/, 'export=1');
  const r = await fetch(url, { cache: 'no-store' });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const { cases } = (await r.json()) as { cases: StaffMissingCase[] };
  const { downloadStaffTableExport } = await import('@/app/lib/staffTableExport');
  const statusName = f.status === 'all' ? 'All' : STATUS_LABEL[f.status];
  await downloadStaffTableExport({
    sheet: 'Missing',
    filename: `Missing_${statusName}`,
    columns: [
      { header: 'No.', width: 7 },
      { header: 'Created (BDT)', width: 22 },
      { header: 'Leader', width: 16, bold: true },
      { header: 'Shop', width: 24 },
      { header: 'Reference', width: 24 },
      { header: 'Amount', width: 12, numeric: true },
      { header: 'Method', width: 13 },
      { header: 'Wallet', width: 11 },
      { header: 'Type', width: 12 },
      { header: 'Status', width: 14 },
      { header: 'Answered By', width: 16 },
      { header: 'Answered (BDT)', width: 22 },
      { header: 'Reason', width: 26, left: true },
      { header: 'Correct Reference', width: 20 },
      { header: 'Remark', width: 30, left: true },
      { header: 'Slip Link', width: 44, left: true },
    ],
    rows: cases.map((c, i) => [
      i + 1,
      whenFull(c.createdAt),
      dash(c.leader),
      c.shopName,
      c.reference,
      c.amount,
      methodLabel(c.method),
      missingWalletLabel(c.walletType),
      c.kind === 'video' ? 'Video Case' : 'Missing',
      STATUS_LABEL[c.status],
      dash(c.answeredBy),
      whenFull(c.answeredAt),
      dash(c.reason),
      dash(c.correctReference),
      dash(c.remark),
      dash(c.proofUrl),
    ]),
  });
}

function query(f: Filters, beforeId?: number) {
  const p = new URLSearchParams({ limit: String(PAGE) });
  if (f.status !== 'all') p.set('status', f.status);
  if (f.method !== 'all') p.set('method', f.method);
  if (f.kind !== 'all') p.set('kind', f.kind);
  if (f.wallet !== 'all') p.set('wallet', f.wallet);
  if (f.q) p.set('q', f.q);
  if (beforeId) p.set('before_id', String(beforeId));
  return `/api/missing-cases?${p}`;
}

export default function MissingCasesView({ refreshKey }: { refreshKey: number }) {
  const [status, setStatus] = useState<Status | 'all'>('all');
  const [method, setMethod] = useState('all');
  const [kind, setKind] = useState('all');
  const [wallet, setWallet] = useState('all');
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setQ(search.trim()), 300);
    return () => clearTimeout(t);
  }, [search]);

  const filters: Filters = { status, method, kind, wallet, q };
  const [retry, setRetry] = useState(0);
  const key = `${refreshKey}.${retry}|${status}|${method}|${kind}|${wallet}|${q}`;
  const [list, setList] = useState<List | null>(null);
  const [moreBusy, setMoreBusy] = useState(false);
  const [viewing, setViewing] = useState<StaffMissingCase | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState(false);
  // Chip counts stay from the last first-page load (status filter doesn't change them).
  const [counts, setCounts] = useState<Counts | null>(null);

  // First page whenever the query changes (or Refresh). A stale answer is dropped.
  useEffect(() => {
    const ctrl = new AbortController();
    fetch(query({ status, method, kind, wallet, q }), { cache: 'no-store', signal: ctrl.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((j: { cases: StaffMissingCase[]; hasMore: boolean; counts: Counts | null }) => {
        setList({ key, cases: j.cases, hasMore: j.hasMore, counts: j.counts, error: null });
        if (j.counts) setCounts(j.counts);
      })
      .catch((err) => {
        if (!ctrl.signal.aborted) setList({ key, cases: [], hasMore: false, counts: null, error: err });
      });
    return () => ctrl.abort();
  }, [key, status, method, kind, wallet, q]);

  const current = list && list.key === key ? list : null;
  const rows = current?.cases ?? [];

  // Next 30 (older) — one request at a time, appended to the same list.
  const loadingMore = useRef(false);
  const loadMore = useCallback(() => {
    if (!current || !current.hasMore || loadingMore.current || !current.cases.length) return;
    loadingMore.current = true;
    setMoreBusy(true);
    const lastId = current.cases[current.cases.length - 1].id;
    fetch(query(filters, lastId), { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((j: { cases: StaffMissingCase[]; hasMore: boolean }) => {
        setList((l) => (l && l.key === key ? { ...l, cases: [...l.cases, ...j.cases.filter((c) => c.id < lastId)], hasMore: j.hasMore } : l));
      })
      .catch(() => {})
      .finally(() => {
        loadingMore.current = false;
        setMoreBusy(false);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- filters is derived from key
  }, [current, key]);

  const scrollRef = useRef<HTMLDivElement>(null);
  const sentinel = useRef<HTMLTableRowElement>(null);
  const loadMoreRef = useRef(loadMore);
  useEffect(() => {
    loadMoreRef.current = loadMore;
  });
  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver((e) => e.some((x) => x.isIntersecting) && loadMoreRef.current(), { root: scrollRef.current, rootMargin: '0px 0px 300px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [current?.hasMore, rows.length]);

  const firstLoad = !counts && !current;
  const headers = ['Created (BDT)', 'Leader', 'Shop', 'Reference', 'Amount', 'Method', 'Wallet', 'Type', 'Status', 'Answered by', 'Answered (BDT)', 'Reason / Remark', 'Slip'];

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-5">
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[10px] border border-[#DEE1E8] bg-white dark:border-[#262B38] dark:bg-[#12151D]">
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] px-4 py-3 dark:border-[#262B38]">
          <div className="flex flex-wrap items-center gap-1">
            {STATUS_TABS.map(([k, label]) => {
              const selected = status === k;
              return (
                <button
                  key={k}
                  type="button"
                  onClick={() => setStatus(k)}
                  aria-pressed={selected}
                  className={`flex h-8 items-center gap-1.5 rounded-lg px-3 text-[12px] transition-colors ${
                    selected ? `${ACCENT_SOFT_BG} font-semibold text-[var(--ui-accent)]` : 'font-medium text-muted-foreground hover:bg-muted hover:text-foreground'
                  }`}
                >
                  {label}
                  <span
                    className={`rounded-md px-1.5 text-[10.5px] font-medium tabular-nums ${
                      selected ? 'bg-white/70 text-[var(--ui-accent)] dark:bg-white/10' : 'bg-[#F1F2F5] text-muted-foreground dark:bg-[#1A1E29]'
                    }`}
                  >
                    {counts ? num(counts[k]) : '−'}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <SearchPill value={search} onChange={setSearch} loading={firstLoad} placeholder="Search shop, reference, leader or wallet" />
            <Select label="Filter by method" value={method} onChange={setMethod} options={[['all', 'All methods'], ['cashout', 'Cashout'], ['sendmoney', 'Send Money']]} />
            <Select label="Filter by type" value={kind} onChange={setKind} options={[['all', 'All types'], ['missing', 'Missing'], ['video', 'Video Case']]} />
            <Select label="Filter by wallet" value={wallet} onChange={setWallet} options={[['all', 'All wallets'], ...MISSING_WALLET_TYPES.map((w): [string, string] => [w, MISSING_WALLET_LABEL[w]])]} />
            <button
              type="button"
              disabled={exporting || !current || !!current.error || !rows.length}
              onClick={() => {
                setExporting(true);
                setExportError(false);
                exportCases(filters)
                  .catch(() => setExportError(true))
                  .finally(() => setExporting(false));
              }}
              aria-label="Export to Excel"
              title={exportError ? 'Export failed — try again' : 'Export what the filters show'}
              className={`${EXPORT_BUTTON_CLASS} ${exportError ? 'border-rose-300 text-rose-600' : ''}`}
            >
              {exporting ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />}
              <span className="hidden xl:inline">{exportError ? 'Retry export' : 'Export'}</span>
            </button>
          </div>
        </div>

        <div ref={scrollRef} className="relative min-h-0 flex-1 overflow-auto">
          {!current && <TableLoadingSpinner overlay />}
          {current?.error ? (
            <div className="p-6">
              <ConnectionErrorState error={classifyFetchError(current.error instanceof Error ? current.error.message : String(current.error))} onRetry={() => setRetry((r) => r + 1)} />
            </div>
          ) : (
            <table className="w-full min-w-[1460px] border-separate border-spacing-0 text-xs">
              <thead>
                <tr className="h-[38px]">
                  {headers.map((h) => (
                    <th key={h} className={`${TH_CLASS} whitespace-nowrap ${h === 'Amount' ? 'text-right' : 'text-left'} ${h === 'Slip' ? STICKY_RIGHT + ' z-[3]' : ''}`}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {current && rows.length === 0 && (
                  <tr>
                    <td colSpan={headers.length} className="px-5 py-12 text-center text-[12px] text-muted-foreground">
                      {q || status !== 'all' || method !== 'all' || kind !== 'all' || wallet !== 'all' ? 'No cases match these filters.' : 'No cases received yet.'}
                    </td>
                  </tr>
                )}
                {rows.map((c) => (
                  <tr key={c.id} className={`${TR_CLASS} hover:bg-muted/30`}>
                    <td className={`${TD_CLASS} whitespace-nowrap tabular-nums text-foreground`}>{when(c.createdAt)}</td>
                    <td className={`${TD_CLASS} whitespace-nowrap text-foreground`}>{c.leader || '−'}</td>
                    <td className={`${TD_CLASS} whitespace-nowrap font-semibold text-foreground`}>{c.shopName}</td>
                    <td className={`${TD_CLASS} whitespace-nowrap tabular-nums text-foreground`}>{c.reference}</td>
                    <td className={`${TD_CLASS} whitespace-nowrap text-right font-semibold tabular-nums text-foreground`}>{num(c.amount)}</td>
                    <td className={`${TD_CLASS} whitespace-nowrap text-foreground`}>{methodLabel(c.method)}</td>
                    <td className={`${TD_CLASS} whitespace-nowrap text-foreground`}>{missingWalletLabel(c.walletType)}</td>
                    <td className={`${TD_CLASS} whitespace-nowrap text-foreground`}>{c.kind === 'video' ? 'Video Case' : 'Missing'}</td>
                    <td className={`${TD_CLASS} whitespace-nowrap`}>
                      <span className={`inline-flex items-center rounded-md border px-2.5 py-1 text-[11px] font-medium ${STATUS_TONE[c.status]}`}>{STATUS_LABEL[c.status]}</span>
                    </td>
                    <td className={`${TD_CLASS} whitespace-nowrap text-foreground`}>{c.answeredBy || '−'}</td>
                    <td className={`${TD_CLASS} whitespace-nowrap tabular-nums text-foreground`}>{when(c.answeredAt)}</td>
                    <td className={`${TD_CLASS} max-w-[260px] text-foreground`}>
                      <ReasonCell c={c} />
                    </td>
                    <td className={`${TD_CLASS} whitespace-nowrap ${STICKY_RIGHT} bg-white dark:bg-[#12151D]`}>
                      <button
                        type="button"
                        onClick={() => setViewing(c)}
                        className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-2.5 text-[11px] font-medium text-[var(--ui-accent)] hover:border-[var(--ui-accent)] dark:border-[#262B38] dark:bg-[#12151D]"
                      >
                        {c.kind === 'video' ? <Play size={11} /> : <ImageIcon size={12} />}
                        {c.kind === 'video' ? 'Play' : 'View'}
                      </button>
                    </td>
                  </tr>
                ))}
                {current?.hasMore && (
                  <tr ref={sentinel}>
                    <td colSpan={headers.length} className="px-5 py-4 text-center text-[11px] text-muted-foreground">
                      {moreBusy ? 'Loading more…' : 'Scroll for more'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          )}
        </div>

        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-[#E2E8F0] px-4 py-2.5 text-[11px] text-muted-foreground dark:border-[#262B38]">
          <span>{firstLoad ? ' ' : `Showing ${num(rows.length)} of ${num(counts ? counts[status] : rows.length)} case${(counts ? counts[status] : rows.length) === 1 ? '' : 's'}`}</span>
          <span>Times in Bangladesh time (GMT+6). Newest first · 30 at a time.</span>
        </div>
      </div>

      {viewing && <SlipDialog c={viewing} onClose={() => setViewing(null)} />}
    </div>
  );
}

function ReasonCell({ c }: { c: StaffMissingCase }) {
  const parts = [c.reason, c.correctReference && `Correct ref: ${c.correctReference}`, c.remark].filter(Boolean) as string[];
  if (!parts.length) return <span className="text-muted-foreground">−</span>;
  const text = parts.join(' · ');
  return (
    <span className="block truncate" title={text}>
      {text}
    </span>
  );
}

function Select({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: [string, string][] }) {
  return (
    <div className="relative">
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className={FILTER_SELECT_CLASS}>
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
      <svg viewBox="0 0 16 16" width="10" height="10" fill="none" className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[#6B7280]" aria-hidden>
        <path d="M4 6l4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </div>
  );
}

// The slip / video, loaded straight from its link only when this opens.
function SlipDialog({ c, onClose }: { c: StaffMissingCase; onClose: () => void }) {
  const [st, setSt] = useState<'loading' | 'ok' | 'err'>('loading');
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', k);
    return () => document.removeEventListener('keydown', k);
  }, [onClose]);
  const video = c.kind === 'video';
  const rows: [string, string][] = [
    ['Leader', c.leader || '−'],
    ['Shop', c.shopName],
    ['Reference', c.reference],
    ['Amount', num(c.amount)],
    ['Method', methodLabel(c.method)],
    ['Wallet', missingWalletLabel(c.walletType)],
    ['Type', video ? 'Video Case' : 'Missing'],
    ['Status', STATUS_LABEL[c.status]],
    ['Created', when(c.createdAt)],
    ['Expires', when(c.expiresAt)],
    ['Answered by', c.answeredBy || '−'],
    ['Answered', when(c.answeredAt)],
    ...(c.reason ? ([['Reason', c.reason]] as [string, string][]) : []),
    ...(c.correctReference ? ([['Correct reference', c.correctReference]] as [string, string][]) : []),
    ...(c.remark ? ([['Remark', c.remark]] as [string, string][]) : []),
  ];
  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/50 p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={`${video ? 'Slip video' : 'Slip'} for ${c.reference}`} className="flex max-h-[92vh] w-full max-w-[1000px] flex-col overflow-hidden rounded-2xl bg-white shadow-2xl dark:bg-[#12151D] md:flex-row">
        <div className="relative flex min-h-[260px] flex-1 items-center justify-center bg-[#0B0D12]">
          {video ? (
            <video src={c.proofUrl} controls autoPlay playsInline preload="auto" className="max-h-[86vh] w-full object-contain" onLoadedMetadata={() => setSt('ok')} onError={() => setSt('err')} />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element -- external slip link shown as-is (never copied to our server)
            <img src={c.proofUrl} alt={`Slip for ${c.reference}`} referrerPolicy="no-referrer" className="max-h-[86vh] w-full object-contain" onLoad={() => setSt('ok')} onError={() => setSt('err')} />
          )}
          {st === 'loading' && <span className="absolute text-[12px] text-white/70">Loading…</span>}
          {st === 'err' && <span className="absolute px-6 text-center text-[12px] text-white/80">Could not load the {video ? 'video' : 'slip'}. Try “Open link”.</span>}
        </div>
        <div className="flex w-full shrink-0 flex-col md:w-[320px]">
          <div className="flex items-center justify-between border-b border-[#E2E8F0] px-5 py-4 dark:border-[#262B38]">
            <h2 className="text-[14px] font-bold text-foreground">{video ? 'Slip Video Proof' : 'Slip Proof'}</h2>
            <button type="button" aria-label="Close" onClick={onClose} className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground">
              <X size={16} />
            </button>
          </div>
          <dl className="grid flex-1 content-start grid-cols-[auto_1fr] gap-x-4 gap-y-2.5 overflow-y-auto px-5 py-4 text-[12px]">
            {rows.map(([k, v]) => (
              <div key={k} className="contents">
                <dt className="text-muted-foreground">{k}</dt>
                <dd className="break-words font-medium text-foreground">{v}</dd>
              </div>
            ))}
          </dl>
          <div className="border-t border-[#E2E8F0] px-5 py-3 dark:border-[#262B38]">
            <a href={c.proofUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[var(--ui-accent)] hover:underline">
              <ExternalLink size={13} /> Open link
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
