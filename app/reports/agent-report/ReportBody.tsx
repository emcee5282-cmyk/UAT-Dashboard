'use client';

// Agent Report — the body every level shares (one general report layout for
// LEADER / GROUP / SHOP): 6 KPI tiles, then the report card:
//   toolbar      title (LEADER) or path bar (GROUP / SHOP) · search ·
//                Merge wallets (SHOP)
//   info strip   GROUP / SHOP only (passed in as `strip`)
//   table        one-row header (single color), sticky header, sticky
//                first column, sticky open row, sticky GRAND TOTAL — one
//                scroll box, daily / wallet rows inline (no nested scroll)
//   footer       count · hint
//
// Clicking a row opens its daily section below it (one at a time) — or, for a
// merged shop, its wallet rows. Clicking the NAME goes one level deeper (not
// on the SHOP level). Rows A–Z. Display only: every figure comes from
// agentReportMath, untouched.
//
// Coming back keeps the place: this page's expanded row, the table scroll
// and the page scroll (agentReportNav places, keyed per line + leader + group).
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useRouter } from 'next/navigation';
import { Search } from 'lucide-react';
import TableLoadingSpinner from '@/app/components/TableLoadingSpinner';
import {
  commPct,
  grandTotal,
  runBalances,
  summarize,
  PCT_KEYS,
  REPORT_COLUMNS,
  type DayMovement,
  type PctKey,
  type ReportKey,
  type ReportTotals,
} from '@/app/lib/agentReportMath';
import { compareShopNames, type ShopRate } from '@/app/lib/agentReport';
import { getPlace, savePlace } from './agentReportNav';
import { contentTop, useWholeRowScroll } from './useWholeRowScroll';
import { DASH, EMPTY_DAYS_TEXT, displayDate, money, moneyBalance, parseAccount } from './reportFormat';

// rate: SHOP level only — kept on the row data but not drawn.
// wallets: SHOP level with Merge wallets on — the shop's wallet rows (the
// row itself is their sum), shown instead of daily rows when expanded.
export type BodyRow = { name: string; opening: number | null; sdp?: number | null; days: DayMovement[]; rate?: ShopRate | null; wallets?: BodyRow[] };

// Table-box height = the space left on screen under it, so the page itself
// doesn't scroll (only the table does) — filled exactly to <main>'s bottom
// padding, same bottom gap as Pending Balance. Never below MIN_BOX_HEIGHT (very short windows scroll
// the page instead).
const MIN_BOX_HEIGHT = 320;

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

// SHOP level count — the same words in the info strip, footer and GRAND TOTAL:
// "N accounts" (one per wallet), or "X shops (N wallets)" when merged.
export const accountsLabel = (wallets: number, shops?: number) =>
  shops === undefined ? plural(wallets, 'account') : `${plural(shops, 'shop')} (${plural(wallets, 'wallet')})`;

type Col = (typeof REPORT_COLUMNS)[number];
const isZero = (v: number | null | undefined) => v === null || v === undefined || Math.abs(v) < 0.005;

// Balance w/o COMM is the first visible balance column → divider before it.
function firstBalanceKey(cols: Col[]): ReportKey | null {
  return cols.find((c) => c.balance)?.key ?? null;
}

// DP / WD / TL COMM carry a small muted second line (commPct), only when the
// value isn't zero. `pctText` overrides it (merged shops: "mixed").
function Cells({ values, cols, pctText }: { values: Partial<ReportTotals>; cols: Col[]; pctText?: Partial<Record<PctKey, string>> }) {
  const balStart = firstBalanceKey(cols);
  return (
    <>
      {cols.map((c) => {
        const v = values[c.key];
        const m = c.balance ? moneyBalance(v ?? null) : money(v ?? null);
        const isPct = (PCT_KEYS as readonly string[]).includes(c.key);
        const cls = `tabular-nums ${m.cls} ${c.balance ? 'ar-bal' : ''} ${c.key === 'balanceWithComm' ? 'ar-bwc' : ''} ${c.key === balStart ? 'ar-bs' : ''}`;
        if (isPct && !isZero(v)) {
          const pct = pctText?.[c.key as PctKey] ?? (() => {
            const p = commPct(values, c.key as PctKey);
            return p == null ? null : `${p.toFixed(2)}%`;
          })();
          return (
            <td key={c.key} className={cls}>
              <span className="ar-pc">
                <span>{m.text}</span>
                {pct && <span className="ar-pct">{pct}</span>}
              </span>
            </td>
          );
        }
        return <td key={c.key} className={cls}>{m.text}</td>;
      })}
    </>
  );
}

export function LastUpdate({ at }: { at: string | null | undefined }) {
  if (!at) return null;
  return (
    <span className="hidden text-[10.5px] text-muted-foreground sm:inline">
      Last Update:{' '}
      <span className="font-[500]! tabular-nums">
        {new Date(at).toLocaleTimeString('en-US', { timeZone: 'Asia/Manila', hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true })}
      </span>
    </span>
  );
}

const Chevron = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M9 6l6 6-6 6" />
  </svg>
);

// SHOP level first column: bold shop code, raw account (or "N wallets"
// when merged) underneath. Unparseable → raw name only. (Wallet-type chips
// removed on request.)
function ShopLabel({ row }: { row: BodyRow }) {
  if (row.wallets) {
    return (
      <span className="ar-sl">
        <span className="ar-sl1">
          <b className="ar-code" title={row.name}>{row.name}</b>
        </span>
        <span className="ar-sub">{plural(row.wallets.length, 'wallet')}</span>
      </span>
    );
  }
  const p = parseAccount(row.name);
  return (
    <span className="ar-sl">
      <span className="ar-sl1">
        <b className="ar-code" title={p.parsed ? p.code : row.name}>{p.parsed ? p.code : row.name}</b>
      </span>
      {p.parsed && <span className="ar-sub" title={row.name}>{row.name}</span>}
    </span>
  );
}

type Row = BodyRow & { totals: ReportTotals; walletRows?: Row[] };

const withTotals = (r: BodyRow): Row => ({
  ...r,
  totals: summarize(r.opening, r.days, r.sdp ?? null),
  walletRows: r.wallets?.map(withTotals).sort((a, b) => compareShopNames(a.name, b.name)),
});

// Merged shop's % line: the wallets' own rates; one value when they agree,
// "mixed" when they differ.
function mergedPct(row: Row): Partial<Record<PctKey, string>> | undefined {
  if (!row.walletRows) return undefined;
  const out: Partial<Record<PctKey, string>> = {};
  for (const key of PCT_KEYS) {
    const seen = new Set<string>();
    for (const w of row.walletRows) {
      if (isZero(w.totals[key])) continue;
      const p = commPct(w.totals, key);
      if (p != null) seen.add(p.toFixed(2));
    }
    if (seen.size > 1) out[key] = 'mixed';
  }
  return out;
}

export default function ReportBody({
  rows: input,
  loading,
  place,
  mainRef,
  unit,
  firstHeader,
  cardTitle,
  crumb,
  toolbarExtra,
  strip,
  nameHref,
  wide,
}: {
  rows: BodyRow[];
  loading: boolean;
  place: string; // agentReportNav.placeKey for this page
  mainRef: RefObject<HTMLElement | null>;
  unit: 'leader' | 'group' | 'shop';
  firstHeader: string;
  cardTitle?: string; // LEADER level: toolbar left side
  crumb?: ReactNode; // GROUP / SHOP levels: path bar, toolbar left side
  toolbarExtra?: ReactNode; // SHOP level: Merge wallets
  strip?: ReactNode;
  nameHref?: (name: string) => string; // absent = names are plain text (SHOP level)
  wide?: boolean; // SHOP level: 280px first column, two-line shop label
}) {
  const router = useRouter();
  const [openRow, setOpenRow] = useState<string | null>(() => getPlace(place).open);
  const [query, setQuery] = useState('');
  const scrollRef = useRef<HTMLDivElement>(null);
  const theadRef = useRef<HTMLTableSectionElement>(null);
  const footRef = useRef<HTMLTableSectionElement>(null);
  const justOpened = useRef<string | null>(null);
  const restored = useRef(false);

  const rows: Row[] = useMemo(() => input.map(withTotals).sort((a, b) => compareShopNames(a.name, b.name)), [input]);
  const totals = useMemo(() => grandTotal(rows.map((r) => r.totals)), [rows]);
  const merged = rows.some((r) => r.walletRows);
  const walletCount = merged ? rows.reduce((n, r) => n + (r.walletRows?.length ?? 1), 0) : rows.length;

  const cols = REPORT_COLUMNS;
  const balStart = firstBalanceKey(cols);

  // Toolbar search — only hides rows; GRAND TOTAL and the footer count stay all-rows.
  const shown = useMemo(() => {
    const base = rows;
    const q = query.trim().toUpperCase();
    if (!q) return base;
    return base.filter((r) => r.name.toUpperCase().includes(q) || r.walletRows?.some((w) => w.name.toUpperCase().includes(q)));
  }, [rows, query]);
  // Open row: pinned right under the header while its own days are on
  // screen; once the section's last row scrolls up to it, it is pushed up
  // with the section and releases — never stays over the next row. Also
  // sizes the box to a whole number of rows.
  const pinOpenRow = useCallback(() => {
    const box = scrollRef.current;
    const head = theadRef.current;
    if (!box || !head) return;
    const hh = head.offsetHeight;
    const fh = footRef.current?.offsetHeight ?? 0;
    box.style.setProperty('--ar-hh', `${hh}px`);
    box.style.setProperty('--ar-fh', `${fh}px`);
    // The page's <main> straight from the DOM: on a mount with cached data
    // this runs before React has attached the parent's mainRef (child layout
    // effects fire first), which left the box at MIN_BOX_HEIGHT (7 rows).
    const main = mainRef.current ?? box.closest('main');
    const card = box.closest('section');
    let max = MIN_BOX_HEIGHT;
    if (main && card) {
      const boxTop = box.getBoundingClientRect().top - main.getBoundingClientRect().top + main.scrollTop;
      const belowBox = card.getBoundingClientRect().bottom - box.getBoundingClientRect().bottom; // footer strip + border
      // Gap under the card = <main>'s own bottom padding (pb-6 / md:pb-8),
      // so the content ends exactly at the window's bottom edge.
      const gap = parseFloat(getComputedStyle(main).paddingBottom) || 0;
      max = Math.max(MIN_BOX_HEIGHT, Math.floor(main.clientHeight - boxTop - belowBox - gap));
    }
    // Exact fill (no whole-row trim — that left up to one row of empty
    // space under the card, unlike Pending Balance).
    box.style.maxHeight = `${max}px`;
    box.style.height = `${max}px`;

    const tr = box.querySelector<HTMLTableRowElement>('tr.ar-lr.ar-open');
    if (tr && tr.parentElement) {
      const limit = tr.parentElement.getBoundingClientRect().bottom - box.getBoundingClientRect().top - tr.offsetHeight;
      tr.style.setProperty('--ar-st', `${Math.min(hh, limit)}px`);
    }
  }, [mainRef]);

  // Row stops: the scrollTop at which each row sits exactly under the
  // header — or, for an open row's daily / wallet rows, exactly under the
  // pinned row. Measured from the <tbody> / plain rows (a sticky row moves).
  const rowStops = useCallback((): number[] => {
    const box = scrollRef.current;
    const head = theadRef.current;
    if (!box || !head) return [];
    const hh = head.offsetHeight;
    const stops: number[] = [];
    box.querySelectorAll<HTMLTableSectionElement>('tbody[data-row]').forEach((tbody) => {
      const lead = tbody.querySelector<HTMLTableRowElement>('tr.ar-lr');
      stops.push(contentTop(box, tbody) - hh);
      if (lead?.classList.contains('ar-open')) {
        const pinned = lead.offsetHeight;
        tbody.querySelectorAll<HTMLTableRowElement>('tr:not(.ar-lr)').forEach((tr) => stops.push(contentTop(box, tr) - hh - pinned));
      }
    });
    return stops;
  }, []);

  useWholeRowScroll(scrollRef, rowStops, !loading);

  // After opening: scroll the box so the opened row sits under the header.
  useLayoutEffect(() => {
    const box = scrollRef.current;
    if (box && openRow && justOpened.current === openRow) {
      const tbody = box.querySelector<HTMLTableSectionElement>(`tbody[data-row="${CSS.escape(openRow)}"]`);
      if (tbody && theadRef.current) box.scrollTop = contentTop(box, tbody) - theadRef.current.offsetHeight;
    }
    justOpened.current = null;
    pinOpenRow();
  }, [openRow, pinOpenRow]);

  // Measure once the rows are on screen (and whenever the visible rows or
  // columns change); the first time, put the table and page back where they
  // were (returning to this page).
  useLayoutEffect(() => {
    if (loading) return;
    pinOpenRow();
    if (!restored.current) {
      restored.current = true;
      const p = getPlace(place);
      if (scrollRef.current) {
        scrollRef.current.scrollTop = p.top;
        scrollRef.current.scrollLeft = p.left;
      }
      const main = scrollRef.current?.closest('main'); // not mainRef — may not be attached yet (see pinOpenRow)
      if (main) main.scrollTop = p.page;
      pinOpenRow();
    }
  }, [loading, shown, pinOpenRow, place, mainRef]);

  useEffect(() => {
    window.addEventListener('resize', pinOpenRow);
    return () => window.removeEventListener('resize', pinOpenRow);
  }, [pinOpenRow]);

  // Page scroll is remembered too (only after the restore above).
  useEffect(() => {
    const main = mainRef.current;
    if (!main) return;
    const onScroll = () => {
      if (restored.current) savePlace(place, { page: main.scrollTop });
    };
    main.addEventListener('scroll', onScroll, { passive: true });
    return () => main.removeEventListener('scroll', onScroll);
  }, [mainRef, place]);

  function onBoxScroll() {
    pinOpenRow();
    const box = scrollRef.current;
    if (box && restored.current) savePlace(place, { top: box.scrollTop, left: box.scrollLeft });
  }

  function toggle(name: string) {
    const next = openRow === name ? null : name;
    justOpened.current = next;
    setOpenRow(next);
    savePlace(place, { open: next });
  }

  function onRowClick(e: React.MouseEvent, name: string) {
    if ((e.target as HTMLElement).closest('.ar-lk, .ar-cv')) return;
    if (String(window.getSelection() ?? '').length > 0) return; // copying text, not toggling
    toggle(name);
  }

  const countLabel = unit === 'shop' ? accountsLabel(walletCount, merged ? rows.length : undefined) : plural(rows.length, unit);

  return (
    <>
      <section aria-label="Agent report sheet" className="overflow-hidden rounded-[12px] border border-[#E5E7EB] bg-white dark:border-[#262B38] dark:bg-[#12151D]">
        {/* Toolbar: title / path bar left; search, Merge wallets right. */}
        <div className="flex flex-wrap items-center gap-2 border-b border-[#E5E7EB] px-5 py-3 dark:border-[#262B38]">
          <div className="flex min-w-0 flex-1 items-baseline gap-2">
            {crumb ?? (
              <>
                <h2 className="truncate text-[15px] font-bold text-foreground">{cardTitle}</h2>
                <span className="shrink-0 text-[12px] font-medium text-muted-foreground">Amounts in BDT</span>
              </>
            )}
          </div>
          <label className="ar-search">
            <Search size={13} aria-hidden="true" />
            <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`Search ${unit}…`} aria-label={`Search ${unit}`} autoComplete="off" />
          </label>
          {toolbarExtra}
        </div>

        {strip}

        {/* Table runs edge to edge in the card (no inset frame). */}
        <div className="bg-[var(--ink-2)]">
          <div ref={scrollRef} className="ar-scroll dt-scroll" onScroll={onBoxScroll} style={loading ? { minHeight: 300 } : undefined}>
            <table className={`ar-table ${wide ? 'ar-wide' : ''}`}>
              <colgroup>
                <col style={{ width: wide ? 280 : 130 }} />
                {cols.map((c) => <col key={c.key} />)}
              </colgroup>
              <thead ref={theadRef}>
                <tr>
                  <th className="ar-ld">{firstHeader}</th>
                  {cols.map((c) => <th key={c.key} className={c.key === balStart ? 'ar-bs' : undefined}>{c.label}</th>)}
                </tr>
              </thead>
              {!loading && shown.length === 0 && (
                <tbody>
                  <tr className="ar-empty">
                    <td colSpan={cols.length + 1}>{query.trim() ? `No ${unit}s match “${query.trim()}”.` : `No ${unit}s.`}</td>
                  </tr>
                </tbody>
              )}
              {!loading &&
                shown.map((row, i) => {
                  const isOpen = openRow === row.name;
                  const sectionId = `ar-days-${i}`;
                  const days = isOpen && !row.walletRows ? runBalances(row.opening ?? 0, row.days) : [];
                  const name = row.name.toUpperCase();
                  return (
                    <tbody key={row.name} data-row={row.name}>
                      <tr
                        className={`ar-lr ${isOpen ? 'ar-open' : 'dt-row-stagger-in'}`}
                        style={{ ['--stagger-delay' as string]: `${Math.min(i, 12) * 30}ms` }}
                        onClick={(e) => onRowClick(e, row.name)}
                      >
                        <td className="ar-ld">
                          <button
                            type="button"
                            className="ar-cv"
                            aria-expanded={isOpen}
                            aria-controls={sectionId}
                            aria-label={`${isOpen ? 'Hide' : 'Show'} ${row.walletRows ? 'wallets' : 'daily rows'} for ${name}`}
                            onClick={() => toggle(row.name)}
                          >
                            <Chevron />
                          </button>
                          {wide ? (
                            <ShopLabel row={row} />
                          ) : nameHref ? (
                            <button type="button" className="ar-lk" title={`Open ${name}`} onClick={() => router.push(nameHref(row.name))}>
                              {name}
                            </button>
                          ) : (
                            <span className="ar-nm" title={name}>{name}</span>
                          )}
                        </td>
                        <Cells values={row.totals} cols={cols} pctText={mergedPct(row)} />
                      </tr>
                      {isOpen && row.walletRows && (
                        row.walletRows.map((w, j) => (
                          <tr key={w.name} id={j === 0 ? sectionId : undefined} className={`ar-day ar-wl ${j === row.walletRows!.length - 1 ? 'ar-last' : ''}`}>
                            <td className="ar-ld"><ShopLabel row={w} /></td>
                            <Cells values={w.totals} cols={cols} />
                          </tr>
                        ))
                      )}
                      {isOpen && !row.walletRows && (
                        <>
                          <tr className="ar-day ar-ob" id={sectionId}>
                            <td className="ar-ld">OPENING BAL</td>
                            <Cells values={{ balanceWithoutComm: row.opening, balanceWithComm: row.opening }} cols={cols} />
                          </tr>
                          {days.length === 0 ? (
                            <tr className="ar-empty ar-last">
                              <td colSpan={cols.length + 1}>{EMPTY_DAYS_TEXT}</td>
                            </tr>
                          ) : (
                            days.map((d, j) => (
                              <tr
                                key={d.date}
                                className={`ar-day ${j === days.length - 1 ? 'ar-last' : ''} ${isZero(d.deposit) && isZero(d.withdrawal) ? 'ar-quiet' : ''}`}
                              >
                                <td className="ar-ld">{displayDate(d.date)}</td>
                                <Cells values={d} cols={cols} />
                              </tr>
                            ))
                          )}
                        </>
                      )}
                    </tbody>
                  );
                })}
              {!loading && (
                <tfoot ref={footRef}>
                  <tr>
                    <td className="ar-ld">GRAND TOTAL</td>
                    <Cells values={totals} cols={cols} />
                  </tr>
                </tfoot>
              )}
            </table>
            {loading && <TableLoadingSpinner overlay />}
          </div>
        </div>

        <div className="flex flex-wrap justify-between gap-3 border-t border-[#E5E7EB] bg-[var(--ink-2)] px-5 py-2.5 text-[11.5px] font-medium text-muted-foreground dark:border-[#262B38]">
          <span>{loading ? DASH : countLabel}</span>
        </div>
      </section>
    </>
  );
}
