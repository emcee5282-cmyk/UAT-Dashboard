'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import {
  ChevronDown, Columns3, Download, Search, Upload, Wallet,
  Shield, ArrowUpDown,
  Tag, User, FilterX,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { Manrope, Space_Grotesk } from 'next/font/google';
import SettlementHeader from '../components/SettlementHeader';
import ConnectionErrorState from '../components/ConnectionErrorState';
import DataTable from '../components/DataTable';
import CompactTableFooter from '../components/CompactTableFooter';
import EmptyState from '../components/EmptyState';
import TableLoadingSpinner from '../components/TableLoadingSpinner';
import FilterDropdown from '../components/FilterDropdown';
import ColumnsDropdown from '../components/ColumnsDropdown';
import BalanceLimitUploadModal from '../components/BalanceLimitUploadModal';
import BulkImportModal from '../components/BulkImportModal';
import { extractRealShopName } from '../lib/realShopName';
import { classifyFetchError, type ClassifiedError, assertAllOk } from '../lib/errors';
import { fmt, fmtAbbrev, exportNum } from '@/app/lib/format';
import { getPreference, setPreference } from '../lib/preferences';
import { WALLET_STATUS_OPTIONS } from '@/app/lib/balanceEngine';
import {
  CO_COLUMN_IDS,
  displayNum,
  getColumnDisplayText,
  parseNumber,
  sdpDisplay,
  coQueryToParams,
  toProperCase,
  WALLET_TYPE_FILTER_LABELS,
  type CoBalanceQuery,
  type CoBalanceRow,
  type CoBalanceTableResponse,
  type CoColumnKey,
  type CoKpis,
} from '@/app/lib/cashoutBalanceTable';
import { useCan } from '@/app/lib/auth/useSession';

// Page-scoped font override (Manrope for body/labels, Space Grotesk for
// tabular-nums), matching Daily Txn Entry's own treatment and Top Up's port
// of it (app/topup/page.tsx) — per explicit instruction, Balance now
// matches Top Up's typeface exactly, not just its font SIZE. Every other
// page keeps Inter.
const manrope = Manrope({ subsets: ['latin'], variable: '--font-manrope', display: 'swap' });
const spaceGrotesk = Space_Grotesk({ subsets: ['latin'], variable: '--font-space-grotesk', display: 'swap' });

// One table row — shape + helpers shared with the server (app/lib/cashoutBalanceTable.ts).
type MergedRow = CoBalanceRow;

const EMPTY_ROWS: MergedRow[] = [];
const EMPTY_ROSTER: string[] = [];
const EMPTY_KPIS: CoKpis = {
  totalDP: 0, totalWD: 0, totalSdp: 0, totalTopUp: 0, totalSettlement: 0,
  totalBalanceInside: 0, totalRunningBalance: 0, totalOpening: 0, totalAgentWithdrawal: 0,
};

// Permanent column identifiers — same Enterprise Table V2 pattern as
// app/stlm/page.tsx (the canonical reference); this page gets its own
// COLUMN_IDS rather than sharing Settlement's, per that file's own note.
const COLUMN_IDS = CO_COLUMN_IDS;
type ColumnKey = CoColumnKey;

// Column model matches Settlement's ColumnDef shape ({key/label/visible/
// sortable/hideable/align} — `key` kept instead of Settlement's `id` since
// every existing reference on this page already reads `col.key`). None of
// this table's columns are a protected Actions-style column, so all are
// hideable; DEFAULT_HIDDEN below seeds which start hidden.
type ColumnDef = {
  key: ColumnKey;
  label: string;
  visible: boolean;
  sortable: boolean;
  hideable: boolean;
  align: 'left' | 'right' | 'center';
};

// All columns visible by default — Restore Defaults must always land on
// every column checked, none hidden.
const DEFAULT_HIDDEN: ColumnKey[] = [];

const DEFAULT_COLUMNS: ColumnDef[] = [
  { key: COLUMN_IDS.BRAND, label: 'Brand', visible: !DEFAULT_HIDDEN.includes(COLUMN_IDS.BRAND), sortable: true, hideable: true, align: 'left' },
  { key: COLUMN_IDS.LEADER, label: 'Leader', visible: !DEFAULT_HIDDEN.includes(COLUMN_IDS.LEADER), sortable: true, hideable: true, align: 'left' },
  { key: COLUMN_IDS.WALLET_NAME, label: 'Shop Name', visible: !DEFAULT_HIDDEN.includes(COLUMN_IDS.WALLET_NAME), sortable: true, hideable: true, align: 'left' },
  { key: COLUMN_IDS.WALLET_TYPE, label: 'Type', visible: !DEFAULT_HIDDEN.includes(COLUMN_IDS.WALLET_TYPE), sortable: true, hideable: true, align: 'left' },
  { key: COLUMN_IDS.SDP, label: 'SDP', visible: !DEFAULT_HIDDEN.includes(COLUMN_IDS.SDP), sortable: true, hideable: true, align: 'right' },
  { key: COLUMN_IDS.OPENING, label: 'Opening', visible: !DEFAULT_HIDDEN.includes(COLUMN_IDS.OPENING), sortable: true, hideable: true, align: 'right' },
  { key: COLUMN_IDS.TOTAL_DP, label: 'Total DP', visible: !DEFAULT_HIDDEN.includes(COLUMN_IDS.TOTAL_DP), sortable: true, hideable: true, align: 'right' },
  { key: COLUMN_IDS.TOTAL_WD, label: 'Total WD', visible: !DEFAULT_HIDDEN.includes(COLUMN_IDS.TOTAL_WD), sortable: true, hideable: true, align: 'right' },
  { key: COLUMN_IDS.TOP_UP, label: 'Top Up', visible: !DEFAULT_HIDDEN.includes(COLUMN_IDS.TOP_UP), sortable: true, hideable: true, align: 'right' },
  { key: COLUMN_IDS.SETTLEMENT, label: 'Settlement', visible: !DEFAULT_HIDDEN.includes(COLUMN_IDS.SETTLEMENT), sortable: true, hideable: true, align: 'right' },
  { key: COLUMN_IDS.COMPANY_BALANCE, label: 'Company Balance', visible: !DEFAULT_HIDDEN.includes(COLUMN_IDS.COMPANY_BALANCE), sortable: true, hideable: true, align: 'right' },
  { key: COLUMN_IDS.BALANCE_INSIDE, label: 'Balance Inside', visible: !DEFAULT_HIDDEN.includes(COLUMN_IDS.BALANCE_INSIDE), sortable: true, hideable: true, align: 'right' },
  { key: COLUMN_IDS.AGENT_WITHDRAWAL, label: 'Agent Withdrawal', visible: !DEFAULT_HIDDEN.includes(COLUMN_IDS.AGENT_WITHDRAWAL), sortable: true, hideable: true, align: 'right' },
  { key: COLUMN_IDS.SDP_VS_BALANCE, label: 'SDP VS Balance', visible: !DEFAULT_HIDDEN.includes(COLUMN_IDS.SDP_VS_BALANCE), sortable: true, hideable: true, align: 'right' },
  { key: COLUMN_IDS.WALLET_STATUS, label: 'Wallet Status', visible: !DEFAULT_HIDDEN.includes(COLUMN_IDS.WALLET_STATUS), sortable: true, hideable: true, align: 'left' },
];

const COLUMN_VISIBILITY_STORAGE_KEY = 'agentBalanceColumnVisibility';

const COLUMN_ALIGN: Record<ColumnKey, 'left' | 'right' | 'center'> = Object.fromEntries(
  DEFAULT_COLUMNS.map((col) => [col.key, col.align])
) as Record<ColumnKey, 'left' | 'right' | 'center'>;

// This table is plain `table-auto` with no <colgroup> — every column is
// purely content-driven, none has an explicit width. Left alone, whichever
// row currently has the longest value in a given column stretches that
// column to fit it, and since auto-layout only ever looks at the rows
// CURRENTLY in the DOM, paginating/sorting/filtering to a page whose
// longest value differs re-triggers that stretch — every other column
// visibly shifts too (reported: "sobrang haba ng pangalan/value,
// nag-aadjust yung ibang column"). Fixing every column's own width to its
// longest real value across the FULL dataset (rows, not just the current
// page) removes that instability without converting the whole table to
// table-fixed/<colgroup>.
let measureCanvas: HTMLCanvasElement | null = null;
function measureTextWidthPx(text: string, font: string): number {
  if (typeof document === 'undefined') return 0;
  if (!measureCanvas) measureCanvas = document.createElement('canvas');
  const ctx = measureCanvas.getContext('2d');
  if (!ctx) return 0;
  ctx.font = font;
  return ctx.measureText(text).width;
}

// Fonts mirror each cell type's own real classes exactly: plain body text
// (text-[12.5px] font-normal Manrope), the header label (text-[11.5px]
// font-bold Manrope, uppercase — measured via the UPPERCASED label string
// below since uppercase glyphs are wider than mixed-case ones) and
// WalletStatusBadge (text-[11px] font-medium Manrope). Brand is plain text
// now (no badge — matches Top Up), so it shares BODY_TEXT_FONT, no
// dedicated font constant of its own. Kept in sync with the real CSS
// classes below so the canvas measurement stays accurate to what's
// actually rendered, per explicit instruction to match Top Up's own
// typeface (Manrope/Space Grotesk), not just its font size.
const BODY_TEXT_FONT = '400 12.5px Manrope, sans-serif';
const HEADER_TEXT_FONT = '700 11.5px Manrope, sans-serif';
const WALLET_STATUS_BADGE_FONT = '500 11px Manrope, sans-serif';

// px-[12px] cell padding = 12px each side = 24px total, on every cell —
// widened from the earlier 8px per explicit instruction to "maximize the
// spacing" between columns, matching Daily Txn Entry's own brand-grid table
// (app/daily-txn-entry/page.tsx's LedgerCard, px-3/px-3.5). Except
// right-aligned columns, which use asymmetric pl-[12px] pr-[29px] (41px
// total) instead: right-aligned sortable headers position their label
// flush against the padding-right edge (justify-end) and then hang the
// sort icon off the label's own right edge via absolute positioning, so
// the icon extends INTO the padding-right zone rather than being reserved
// for by the column's overall width — a plain 12px right pad isn't enough
// room for it and the icon gets clipped by the header cell's
// overflow-hidden. Same asymmetric convention already established for
// Transfer Queue's numeric columns (app/transfer-queue/page.tsx), just
// widened by the same +4px as the baseline padding.
const CELL_PADDING_PX = 24;
const CELL_PADDING_RIGHT_ALIGN_PX = 41;
// Sort icon + its gap reserve, for sortable headers only (see SortIcon).
const HEADER_SORT_ICON_RESERVE_PX = 19;
// WalletStatusBadge chrome beyond its text: px-2 (8px) each side + 1px
// border each side + the status dot (6px) + its gap-1.5 (6px).
const WALLET_STATUS_BADGE_CHROME_PX = 30;
// Extra breathing room so the longest value never sits flush against the
// next column's edge.
const EXTRA_BREATHING_ROOM_PX = 8;

// For every visible column: measures the longest real value across the
// full dataset (plus each column's own badge chrome, where applicable),
// takes the max against the header label's own required width (so the
// label itself is never the thing that gets clipped), and returns a fixed
// px width to pin both the header and every body cell to.
function computeColumnWidthsPx(rows: MergedRow[], columns: ColumnDef[]): Partial<Record<ColumnKey, number>> {
  const result: Partial<Record<ColumnKey, number>> = {};
  for (const col of columns) {
    const font = col.key === 'walletStatus' ? WALLET_STATUS_BADGE_FONT : BODY_TEXT_FONT;
    const chrome = col.key === 'walletStatus' ? WALLET_STATUS_BADGE_CHROME_PX : 0;
    const cellPadding = col.align === 'right' ? CELL_PADDING_RIGHT_ALIGN_PX : CELL_PADDING_PX;

    let maxTextWidth = 0;
    for (const row of rows) {
      const w = measureTextWidthPx(getColumnDisplayText(row, col.key) ?? '', font);
      if (w > maxTextWidth) maxTextWidth = w;
    }
    const dataWidth = maxTextWidth > 0 ? Math.ceil(maxTextWidth) + chrome + cellPadding + EXTRA_BREATHING_ROOM_PX : 0;

    // Right-aligned sortable headers don't need this reserve added on top —
    // their sort icon lives inside the wider pr-[25px] (already folded into
    // cellPadding above), not in normal flow after the label like left-
    // aligned headers' inline gap-1.5 icon does. Measured in UPPERCASE
    // (matching the header's own `uppercase` CSS transform — Top Up's
    // typography, per explicit instruction) since capital glyphs are wider
    // than the label's own mixed-case string.
    const headerWidth = Math.ceil(measureTextWidthPx(col.label.toUpperCase(), HEADER_TEXT_FONT))
      + cellPadding
      + (col.sortable && col.align !== 'right' ? HEADER_SORT_ICON_RESERVE_PX : 0);

    const width = Math.max(dataWidth, headerWidth);
    if (width > 0) result[col.key] = width;
  }

  // Wallet Status is sized to fit its own longest real value ("Wallet With
  // Issue") but that leaves ~26px of dead space against every shorter
  // badge shown in practice ("Top Up Acc.", "Disconnected", etc.) — made
  // more noticeable by the table's own right-edge fade cue sitting right
  // on top of it. Brand, at the opposite end, is tight around its 2-3
  // char code. Verified against the full live dataset (Playwright,
  // scrollWidth vs clientWidth across all 3,787 rows/8 pages): Wallet
  // Status's real content tops out at 113px against a 139px column, so
  // shifting 20px to Brand still leaves a comfortable margin.
  if (result.walletStatus !== undefined && result.brand !== undefined) {
    result.walletStatus -= 20;
    result.brand += 20;
  }
  return result;
}

const GHOST_BUTTON =
  'inline-flex h-9 items-center gap-1.5 rounded-[8px] border border-[#E2E8F0] px-3 text-[13px] font-medium text-[#475569] transition-[color,background-color,transform] duration-150 ease-[var(--ease-out-strong)] hover:bg-[#E2E8F0] active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ui-accent)] dark:border-[#262B38] dark:text-[#9CA3AF] dark:hover:bg-white/5';

// Responsive action buttons (Refresh/Export/Columns) — icon+text when the
// viewport has room, collapsing to icon-only (40x40, no padding) once space
// gets tight, per explicit instruction. `xl:` is the "has room" breakpoint;
// the label is `hidden` below it, `title` supplies a tooltip either way so
// the icon-only state stays identifiable on hover.
// Compact sizing (matches Wallet Status/Transfer Queue/Top Up/Settlement/
// Opening's own density): h-10/rounded-[12px]/text-[13px] scaled down to
// h-8/rounded-[10px]/text-[11px], gap-1.5 -> gap-[5px] — was left over at
// the old full size while those other pages had already migrated, per
// explicit instruction.
const ICON_BUTTON =
  'flex h-8 w-8 xl:w-auto shrink-0 items-center justify-center xl:justify-start gap-[5px] rounded-[10px] border border-[#E2E8F0] bg-white px-0 xl:px-[10px] text-[11px] font-medium text-[#475569] transition-[color,background-color,border-color,box-shadow,transform] duration-150 ease-[var(--ease-out-strong)] hover:border-[var(--ui-accent)] hover:bg-[#F1F5F9] active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ui-accent)] dark:border-[#262B38] dark:bg-[#12151D] dark:text-[#9CA3AF] dark:hover:bg-white/5';

// Always-icon-only variant (never shows a text label, unlike ICON_BUTTON's
// xl: breakpoint reveal) — Columns only, per explicit instruction to match
// Settlement/Top Up's own Columns button. Refresh/Export keep ICON_BUTTON.
const ICON_ONLY_BUTTON =
  'flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] border border-[#E2E8F0] bg-white text-[11px] font-medium text-[#475569] transition-[color,background-color,border-color,box-shadow,transform] duration-150 ease-[var(--ease-out-strong)] hover:border-[var(--ui-accent)] hover:bg-[#F1F5F9] active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ui-accent)] dark:border-[#262B38] dark:bg-[#12151D] dark:text-[#9CA3AF] dark:hover:bg-white/5';

const PAGE_SIZE_OPTIONS = [50, 100, 250, 500];

// Fixed display order for the mobile card's balances grid.
const BALANCE_GRID_ORDER: ColumnKey[] = [
  'balanceInside', 'agentWithdrawal', 'opening',
  'totalWD', 'topUp', 'totalDP',
  'settlement', 'sdp', 'sdpVsBalance',
];

// One consistent glyph everywhere (never swapped for a different shape) —
// active vs neutral is color-only, per explicit spec: "Keep using the SAME
// icon. Only rotate / change state internally. Do not swap icons."
function SortIcon({ active }: { active: boolean; direction: 'asc' | 'desc' }) {
  return (
    <ArrowUpDown
      size={11}
      className={active ? 'text-indigo-600 dark:text-indigo-400' : 'text-slate-400 dark:text-slate-500'}
    />
  );
}

function headerCellClasses(colKey: ColumnKey, _isSorted: boolean) {
  // Right-aligned columns get asymmetric pl-[12px] pr-[29px] — their sort
  // icon hangs off the right-justified label via absolute positioning
  // (see the sort button JSX below), extending into the padding-right
  // zone rather than being reserved for by the column's own width, so a
  // plain px-[12px] isn't enough room and the icon gets clipped by this
  // header's own overflow-hidden. Same convention as Transfer Queue,
  // widened +4px per explicit "maximize the spacing" instruction, matching
  // Daily Txn Entry's own brand-grid table column spacing.
  const paddingCls = COLUMN_ALIGN[colKey] === 'right' ? 'pl-[12px] pr-[29px]' : 'px-[12px]';
  // Size/weight/case matched to Top Up's own table header cells
  // (app/topup/page.tsx: text-[11.5px] font-bold uppercase tracking-[0.03em])
  // per explicit instruction.
  return `group overflow-hidden whitespace-nowrap ${paddingCls} text-${COLUMN_ALIGN[colKey]} text-[11.5px] font-bold uppercase tracking-[0.03em] text-[#475569] dark:text-[#9CA3AF]`;
}

// Shared hover/focus-driven tooltip state — portal-rendered (see Tooltip
// below) so it's never clipped by the toolbar's overflow-x-auto (per the
// CSS overflow spec, a non-visible x-axis forces the y-axis to clip too).
// Takes the trigger's OWN ref rather than creating one, so callers that
// already need that ref for something else (FilterDropdown/ColumnsDropdown
// anchoring) can share a single ref instead of juggling two.
function useTooltip(triggerRef: React.RefObject<HTMLElement | null>) {
  const [open, setOpen] = useState(false);
  const [rendered, setRendered] = useState(false);
  const [pos, setPos] = useState({ top: 0, left: 0 });

  useEffect(() => {
    if (open) {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (rect) setPos({ top: rect.top - 8, left: rect.left + rect.width / 2 });
      setRendered(true);
    } else {
      const timeout = setTimeout(() => setRendered(false), 150);
      return () => clearTimeout(timeout);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  return {
    open,
    rendered,
    pos,
    handlers: {
      onMouseEnter: () => setOpen(true),
      onMouseLeave: () => setOpen(false),
      onFocus: () => setOpen(true),
      onBlur: () => setOpen(false),
    },
  };
}

// Dark, arrow-tipped, fade-in tooltip — same visual language everywhere it's
// used (all 4 filter triggers + Refresh/Export/Columns/Reset), replacing
// each button's native `title` attribute (which can't be styled and looks
// inconsistent across browsers).
//
// `onlyWhenCompact` — the 4 filters + Refresh/Export/Columns already show
// their own label as text once the toolbar has room (the `xl:` breakpoint);
// a tooltip repeating that same word right underneath is redundant there,
// so those callers pass true to force-hide it via `xl:hidden` once the
// label is visible, showing it again only when the button falls back to
// icon-only below `xl`. Reset never has a label (always icon-only), so it
// omits this and keeps its tooltip visible at every width.
function Tooltip({
  label,
  open,
  pos,
  onlyWhenCompact = false,
}: {
  label: string;
  open: boolean;
  pos: { top: number; left: number };
  onlyWhenCompact?: boolean;
}) {
  if (typeof document === 'undefined') return null;
  return createPortal(
    <div
      style={{ position: 'fixed', top: pos.top, left: pos.left, transform: 'translate(-50%, -100%)' }}
      className={`pointer-events-none z-[9999] whitespace-nowrap rounded-md bg-[#1F2937] px-2.5 py-1.5 text-[12px] text-white transition-opacity duration-150 ease-out ${
        open ? 'opacity-100' : 'opacity-0'
      } ${onlyWhenCompact ? 'xl:hidden' : ''}`}
    >
      {label}
      <span className="absolute left-1/2 top-full h-2 w-2 -translate-x-1/2 -translate-y-1/2 rotate-45 bg-[#1F2937]" />
    </div>,
    document.body
  );
}

// Toolbar filter trigger — Brand/Leader/Wallet Type/Wallet Status. This is
// the trigger button only; the panel beneath it is the shared, cross-page
// FilterDropdown component (app/components/FilterDropdown.tsx). Keeping the
// trigger page-local (rather than folding it into the shared component)
// lets other pages migrate to FilterDropdown later without being forced
// into this exact shape — the shared piece is the premium multi-select
// panel itself, not the button that opens it. Base style is always neutral
// (light border, white bg) per the compact-toolbar redesign spec — active
// state is communicated by the small count badge only, not a whole-button
// color tint, so the row stays visually calm even with filters applied.
function FilterTriggerButton({
  label,
  icon: Icon,
  anyUnchecked,
  selectedCount,
  menuOpen,
  buttonRef,
  onClick,
}: {
  label: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
  anyUnchecked: boolean;
  selectedCount: number;
  menuOpen: boolean;
  buttonRef: React.RefObject<HTMLButtonElement | null>;
  onClick: () => void;
}) {
  const tooltip = useTooltip(buttonRef);
  return (
    <div className="relative">
      <button
        type="button"
        ref={buttonRef}
        onClick={onClick}
        aria-label={label}
        {...tooltip.handlers}
        className="inline-flex h-8 w-8 xl:w-auto shrink-0 items-center justify-center xl:justify-start gap-[5px] rounded-[10px] border border-[#E2E8F0] bg-white px-0 xl:px-[10px] text-[11px] font-medium text-[#475569] transition-[color,background-color,border-color,box-shadow,transform] duration-150 ease-[var(--ease-out-strong)] hover:border-[var(--ui-accent)] hover:bg-[#F1F5F9] active:scale-[0.97] dark:border-[#262B38] dark:bg-[#12151D] dark:text-[#9CA3AF] dark:hover:bg-white/5"
      >
        <Icon size={12} className="text-[#475569] dark:text-[#9CA3AF]" />
        <span className="hidden xl:inline">{label}</span>
        {anyUnchecked && (
          <span className="flex h-[13px] min-w-[13px] animate-[dt-badge-pop_150ms_var(--ease-out-strong)] items-center justify-center rounded-full bg-indigo-600 px-[3px] text-[9px] font-semibold text-white">
            {selectedCount}
          </span>
        )}
        <ChevronDown
          size={11}
          className={`hidden text-[#475569] transition-transform duration-150 ease-[var(--ease-in-out-strong)] dark:text-[#9CA3AF] xl:inline ${menuOpen ? 'rotate-180' : ''}`}
        />
      </button>
      {tooltip.rendered && <Tooltip label={label} open={tooltip.open} pos={tooltip.pos} onlyWhenCompact />}
    </div>
  );
}

// "Reset All Filters" trigger — uses the same shared useTooltip/Tooltip as
// every other toolbar button now.
function ResetFiltersButton({ anyFilterActive, onClick }: { anyFilterActive: boolean; onClick: () => void }) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const tooltip = useTooltip(buttonRef);

  return (
    <div className="relative">
      <button
        ref={buttonRef}
        type="button"
        onClick={() => { if (anyFilterActive) onClick(); }}
        {...tooltip.handlers}
        aria-label="Reset all filters"
        aria-disabled={!anyFilterActive}
        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] border transition-[color,background-color,border-color,transform] duration-150 ease-[var(--ease-out-strong)] ${
          anyFilterActive
            ? 'cursor-pointer border-[#E2E8F0] bg-white text-indigo-600 hover:border-[#FCA5A5] hover:bg-[#FEF2F2] hover:text-[#DC2626] active:scale-[0.97] active:border-[#FCA5A5] active:bg-[#FEF2F2] active:text-[#DC2626] dark:border-[#262B38] dark:bg-[#12151D] dark:text-indigo-400'
            : 'cursor-default border-[#E2E8F0] bg-white text-[#475569] opacity-40 dark:border-[#262B38] dark:bg-[#12151D] dark:text-[#9CA3AF]'
        }`}
      >
        {/* Filled (not just outlined) once a filter is actually active — the
            icon's fill tracks currentColor, so it goes indigo at rest and
            red on hover/active along with the text color above. Stays
            fill="none" (plain Lucide outline) while disabled. */}
        <FilterX size={16} fill={anyFilterActive ? 'currentColor' : 'none'} />
      </button>
      {tooltip.rendered && <Tooltip label="Reset all filters" open={tooltip.open} pos={tooltip.pos} />}
    </div>
  );
}

function walletStatusBadgeClasses(status: string): string {
  switch (status) {
    case 'DP + WD':
    case 'DP Only':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-400 dark:border-emerald-900/50';
    case 'WD Only':
      return 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-500/10 dark:text-amber-400 dark:border-amber-900/50';
    case 'Top Up Acc.':
      return 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-500/10 dark:text-indigo-400 dark:border-indigo-900/50';
    case 'Wallet With Issue':
    case 'Account Problem':
      return 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/10 dark:text-rose-400 dark:border-rose-900/50';
    // Explicit hex per instruction (#F59E0B / Amber 500) — kept as its own
    // literal value rather than Tailwind's amber-50/700 pairing (already
    // used above for WD Only) so the two read as visibly different colors,
    // not just different labels on the same color.
    case 'Disable':
      return 'bg-[#F59E0B]/10 text-[#F59E0B] border-[#F59E0B]/30 dark:bg-[#F59E0B]/15 dark:border-[#F59E0B]/40';
    // Daily/Monthly Reach Limit — Send Money-only in practice (see
    // balanceEngine.ts's computeSendMoneyWalletStatus), kept here too for
    // visual consistency between both pages' badge language. Violet: a
    // real, non-muted color deliberately distinct from every other status
    // here (including Disable's amber), per explicit instruction.
    case 'Daily Reach Limit':
    case 'Monthly Reach Limit':
      return 'bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-500/10 dark:text-violet-400 dark:border-violet-900/50';
    default:
      return 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-500/10 dark:text-slate-400 dark:border-slate-700';
  }
}

function WalletStatusBadge({ status }: { status: string }) {
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-medium transition-[filter] duration-150 hover:brightness-95 dark:hover:brightness-110 ${walletStatusBadgeClasses(status)}`}>
      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" />
      {status}
    </span>
  );
}

// Brand is plain text (no badge) — matches Top Up (app/topup/page.tsx):
// Wallet Status only has a handful of values (color-coding aids scanning),
// but Brand has 10, which would be visually noisy with 10 badge colors.

// Hero KPI card — ported from Daily Txn Entry's own PgBalanceCard
// (app/daily-txn-entry/page.tsx) exactly: big value + a tinted ▲/▼ pill
// showing the net movement vs Opening. Used for Running Balance, the
// biggest figure in the row, per explicit instruction/reference screenshot.
function HeroStatCard({ label, value, openingValue, discrepancy }: { label: string; value: number; openingValue: number; discrepancy?: number }) {
  const change = value - openingValue;
  const up = change >= 0;
  return (
    <div className="kpi-value-fade-in flex flex-col rounded-lg border border-border bg-white px-3 py-2.5 dark:bg-[#12151D]">
      <p className="text-[10px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">{label}</p>
      <div className="flex flex-1 flex-col justify-center gap-1">
        <p className={`text-[19px] font-semibold tabular-nums ${value < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-foreground'}`}>{fmtAbbrev(value)}</p>
        <span
          className={`inline-flex w-fit items-center gap-1 rounded-md px-1.5 py-[3px] text-[10.5px] tabular-nums ${
            up ? 'bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10 dark:text-emerald-400' : 'bg-rose-50 text-rose-600 dark:bg-rose-500/10 dark:text-rose-400'
          }`}
        >
          {up ? '▲' : '▼'} {fmt(Math.abs(change))} vs Opening
        </span>
        {/* Agent Withdrawal total — a second, smaller/plainer line under the
            "vs Opening" badge (not another colored pill, per explicit "don't
            make it too big" instruction), left-aligned in the same bottom
            area, additive to the existing badge rather than replacing it. */}
        {discrepancy !== undefined && (
          <p className="mt-1 text-[10px] font-[440] tabular-nums text-muted-foreground">
            Discrepancy: {fmt(discrepancy)}
          </p>
        )}
      </div>
    </div>
  );
}

// Grid KPI card — ported from Daily Txn Entry's own StatCard
// (app/daily-txn-entry/page.tsx) exactly. `variant="deduction"` reds
// Total WD/Settlement (stored as positive magnitudes but read as
// deductions), per explicit instruction — everything else (including
// Total DP, kept neutral/black per explicit instruction) stays neutral,
// red only if the raw value itself is negative.
function GridStatCard({ label, value, variant }: { label: string; value: number; variant?: 'deduction' }) {
  const colorClass =
    variant === 'deduction' && value !== 0 ? 'text-rose-600 dark:text-rose-400'
    : value < 0 ? 'text-rose-600 dark:text-rose-400'
    : 'text-foreground';
  return (
    <div className="kpi-value-fade-in flex flex-1 flex-col justify-between gap-0.5 rounded-lg border border-border bg-white px-3 py-2 dark:bg-[#12151D]">
      <p className="text-[10px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">{label}</p>
      <p className={`text-[15.5px] font-semibold tabular-nums ${colorClass}`}>{fmt(value)}</p>
    </div>
  );
}

// Mobile card grid fields — mirrors renderCell's data + colors, minus the
// columns (walletName, walletStatus, companyBalance) shown in the card header/hero.
function mobileCardFieldValue(row: MergedRow, key: ColumnKey): { value: string; className: string } {
  switch (key) {
    case 'brand':
      return { value: row.brand, className: 'text-foreground' };
    case 'leader':
      return { value: toProperCase(row.leader), className: 'text-muted-foreground' };
    case 'walletType':
      return { value: row.walletType, className: 'text-muted-foreground' };
    case 'sdp':
      return { value: sdpDisplay(row), className: 'text-foreground' };
    case 'opening':
      return { value: displayNum(row.openingBal), className: 'text-foreground' };
    case 'totalDP': {
      const formatted = displayNum(row.agentTotalDP);
      return { value: formatted, className: formatted === '−' ? 'text-foreground' : 'text-emerald-600 dark:text-emerald-400' };
    }
    case 'totalWD': {
      const formatted = displayNum(row.agentTotalWD);
      const isZero = formatted === '−';
      return { value: isZero ? formatted : `-${formatted}`, className: isZero ? 'text-foreground' : 'text-rose-600 dark:text-rose-400' };
    }
    case 'topUp': {
      const formatted = displayNum(row.totalTopUp);
      return { value: formatted, className: 'text-foreground' };
    }
    case 'settlement': {
      const formatted = displayNum(row.totalStlm);
      const isZero = formatted === '−';
      return { value: isZero ? formatted : `-${formatted}`, className: isZero ? 'text-foreground' : 'text-rose-600 dark:text-rose-400' };
    }
    case 'balanceInside':
      return { value: displayNum(String(row.balanceInside ?? 0)), className: 'text-foreground' };
    case 'agentWithdrawal':
      return { value: displayNum(String(row.agentWithdrawal)), className: 'text-foreground' };
    case 'sdpVsBalance':
      return { value: row.sdpVsBalance > 0 ? displayNum(String(Math.abs(row.sdpVsBalance))) : '−', className: 'text-foreground' };
    default:
      return { value: '−', className: 'text-foreground' };
  }
}

function renderCell(row: MergedRow, key: ColumnKey, colWidthsPx?: Partial<Record<ColumnKey, number>>) {

  // Neutral text scheme matches Settlement's own renderCell base exactly
  // (app/stlm/page.tsx:686) — plain values carry no semantic color; only
  // Brand and Wallet Status stay as their own badge components. Total DP/
  // Total WD/Settlement are the explicit exception: green for inflow (DP),
  // red + a leading "-" for outflows (WD, Settlement — stored as positive
  // magnitudes but read as deductions), neutral whenever the value is
  // zero/blank (the em-dash). Top Up is neutral (no color), matching the
  // Amount column's own plain styling on the actual Top Up tab
  // (app/topup/page.tsx) — same convention applied to Send Money's own
  // Balance page (app/sendmoney/balances/page.tsx). Company Balance stays
  // fully neutral, no exception.
  // Right-aligned data must match the header's own asymmetric pl-[12px]
  // pr-[29px] inset (see headerCellClasses), not the cell's true right
  // edge, or the numbers drift out of alignment with their header label.
  // Widened +4px per explicit "maximize the spacing" instruction, matching
  // Daily Txn Entry's own brand-grid table column spacing.
  const dataPaddingCls = COLUMN_ALIGN[key] === 'right' ? 'pl-[12px] pr-[29px]' : 'px-[12px]';
  // Size AND row density matched to Top Up's own table body cells
  // (app/topup/page.tsx: text-[12.5px], py-1.5 = 6px) per explicit
  // instruction — color kept as this page's own established token (font
  // style/size only, not color).
  const baseNoColor = `whitespace-nowrap ${dataPaddingCls} py-[6px] text-${COLUMN_ALIGN[key]} text-[12.5px] leading-[16px] font-normal`;
  const base = `${baseNoColor} text-[#111827] dark:text-[#E5E7EB]`;
  // Every column gets the same fixed width treatment (see
  // computeColumnWidthsPx above) — not just Shop Name.
  const width = colWidthsPx?.[key];
  const cellStyle = width ? { width, minWidth: width } : undefined;

  switch (key) {
    case 'brand':
      return <td key={key} style={cellStyle} title={row.brand} className={base}>{row.brand}</td>;
    case 'leader':
      return <td key={key} style={cellStyle} className={base}>{toProperCase(row.leader)}</td>;
    case 'walletName':
      return <td key={key} style={cellStyle} className={base}>{row.agentName}</td>;
    case 'walletType':
      return <td key={key} style={cellStyle} className={base}>{row.walletType}</td>;
    case 'sdp':
      return <td key={key} style={cellStyle} className={`${base} tabular-nums`}>{sdpDisplay(row)}</td>;
    case 'opening':
      return <td key={key} style={cellStyle} className={`${base} tabular-nums`}>{displayNum(row.openingBal)}</td>;
    case 'totalDP': {
      const formatted = displayNum(row.agentTotalDP);
      const color = formatted === '−' ? 'text-[#111827] dark:text-[#E5E7EB]' : 'text-emerald-600 dark:text-emerald-400';
      return <td key={key} style={cellStyle} className={`${baseNoColor} tabular-nums ${color}`}>{formatted}</td>;
    }
    case 'totalWD': {
      const formatted = displayNum(row.agentTotalWD);
      const isZero = formatted === '−';
      const color = isZero ? 'text-[#111827] dark:text-[#E5E7EB]' : 'text-rose-600 dark:text-rose-400';
      return <td key={key} style={cellStyle} className={`${baseNoColor} tabular-nums ${color}`}>{isZero ? formatted : `-${formatted}`}</td>;
    }
    case 'topUp': {
      const formatted = displayNum(row.totalTopUp);
      return <td key={key} style={cellStyle} className={`${base} tabular-nums`}>{formatted}</td>;
    }
    case 'settlement': {
      const formatted = displayNum(row.totalStlm);
      const isZero = formatted === '−';
      const color = isZero ? 'text-[#111827] dark:text-[#E5E7EB]' : 'text-rose-600 dark:text-rose-400';
      return <td key={key} style={cellStyle} className={`${baseNoColor} tabular-nums ${color}`}>{isZero ? formatted : `-${formatted}`}</td>;
    }
    case 'balanceInside':
      return <td key={key} style={cellStyle} className={`${base} tabular-nums`}>{displayNum(String(row.balanceInside ?? 0))}</td>;
    case 'agentWithdrawal':
      return <td key={key} style={cellStyle} className={`${base} tabular-nums`}>{displayNum(String(row.agentWithdrawal))}</td>;
    case 'sdpVsBalance':
      return <td key={key} style={cellStyle} className={`${base} tabular-nums`}>{row.sdpVsBalance > 0 ? displayNum(String(Math.abs(row.sdpVsBalance))) : '−'}</td>;
    case 'walletStatus':
      return <td key={key} style={cellStyle} className={base}><WalletStatusBadge status={row.walletStatus} /></td>;
    case 'companyBalance': {
      const color = row.runningBalance < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-[#111827] dark:text-[#E5E7EB]';
      return <td key={key} style={cellStyle} className={`${baseNoColor} tabular-nums ${color}`}>{displayNum(row.runningBalance)}</td>;
    }
    default:
      return <td key={key} style={cellStyle} className={`${base} tabular-nums`}>{displayNum(row.runningBalance)}</td>;
  }
}

export default function AgentBalance() {
  // UI-only (the import API enforces data.upload server-side).
  const canUpload = useCan('page.balance.upload');
  // One server page at a time (/api/v2/agentbal/table): the 50ish
  // rows on screen + KPI totals + filter counts over EVERY matching shop.
  const [data, setData] = useState<CoBalanceTableResponse | null>(null);
  // A widest-few sample over all shops keeps column widths fixed to the full
  // dataset, not just the page on screen.
  const widthSamples = data?.widthSamples;
  const colWidthsPx = useMemo(() => computeColumnWidthsPx(widthSamples ?? [], DEFAULT_COLUMNS), [widthSamples]);

  const [loading, setLoading] = useState(true);
  // Skeleton -> real data is a real two-step cross-fade, not an instant
  // swap: the skeleton fades OUT in place for 120ms (same tbody node, so
  // the opacity transition actually plays), then real rows replace it and
  // fade IN over 200ms. Refreshing (loading flips back true) snaps
  // straight back to the skeleton — only the appearance of data needs the
  // soft landing. Matches Settlement's own established pattern.
  const [rowsPhase, setRowsPhase] = useState<'skeleton' | 'fadingOut' | 'table'>('skeleton');
  useEffect(() => {
    if (loading) {
      setRowsPhase('skeleton');
      return;
    }
    setRowsPhase('fadingOut');
    const timeout = setTimeout(() => setRowsPhase('table'), 120);
    return () => clearTimeout(timeout);
  }, [loading]);
  const [error, setError] = useState<ClassifiedError | null>(null);
  const [spinning, setSpinning] = useState(false);
  // Bulk Import Balance Limit's own last-upload timestamp — THIS page's own
  // data source (agent_wallets/Company Balance etc all come from this
  // upload), shown in the header's switcher row. Previously this page also
  // showed Opening's own last-upload timestamp there — removed per explicit
  // correction: each page must show only its OWN source's timestamp, never
  // a borrowed one from a different upload (Opening's own timestamp stays
  // on Opening's own page, unaffected). See fetchData's Sheets-path branch
  // below for the other source; Postgres-path (isPostgresSourceEnabled)
  // fetches it via /api/v2/agentbal's own lastImport field.
  const lastBalanceLimitUploadIso = data?.lastBalanceLimitUpload ?? null;
  const lastBalanceLimitUpload = useMemo(() => (lastBalanceLimitUploadIso ? new Date(lastBalanceLimitUploadIso) : null), [lastBalanceLimitUploadIso]);
  const [searchTerm, setSearchTerm] = useState('');
  const [leaderFilter, setLeaderFilter] = useState<Record<string, boolean>>({});
  const [brandFilter, setBrandFilter] = useState<Record<string, boolean>>({});
  const [walletTypeFilter, setWalletTypeFilter] = useState<Record<string, boolean>>({});
  const [sortColumn, setSortColumn] = useState<ColumnKey>('companyBalance');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('desc');
  const [brandMenuOpen, setBrandMenuOpen] = useState(false);
  const [leaderMenuOpen, setLeaderMenuOpen] = useState(false);
  const [walletTypeMenuOpen, setWalletTypeMenuOpen] = useState(false);
  const [walletStatusMenuOpen, setWalletStatusMenuOpen] = useState(false);

  // Column Visibility (Enterprise Table V2) — same model/persistence as
  // app/stlm/page.tsx: read saved preference once on mount (gated by
  // `mounted`), written on every change thereafter.
  const [columnDefs, setColumnDefs] = useState<ColumnDef[]>(DEFAULT_COLUMNS);
  const [columnsMenuOpen, setColumnsMenuOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const columnsButtonRef = useRef<HTMLButtonElement>(null);
  const exportButtonRef = useRef<HTMLButtonElement>(null);
  const uploadButtonRef = useRef<HTMLButtonElement>(null);
  const exportTooltip = useTooltip(exportButtonRef);
  const columnsTooltip = useTooltip(columnsButtonRef);
  const uploadTooltip = useTooltip(uploadButtonRef);
  // Phase 8b — Balance Limit upload wizard's own open/close state. Sourced
  // from app/agentbal/page.tsx's already-loaded `rows` (agentName IS the
  // resolved shop code, same roster agents.agent_code was seeded from), so
  // the modal's client-side preview can flag an unmatched shop before the
  // real upload without a second fetch.
  const [balanceLimitModalOpen, setBalanceLimitModalOpen] = useState(false);
  // "Estimate Opening Balance" ticked in the upload dialog (moved here from
  // the Opening page) — swaps to the Opening estimate wizard. uploadSwapping
  // skips both dialogs' open/close animation so the swap looks like one dialog.
  const [estimateOpeningOpen, setEstimateOpeningOpen] = useState(false);
  const [uploadSwapping, setUploadSwapping] = useState(false);

  const [walletStatusFilter, setWalletStatusFilter] = useState<Record<string, boolean>>(
    () => Object.fromEntries(WALLET_STATUS_OPTIONS.map((status) => [status, true]))
  );
  const [page, setPage] = useState(1);
  const [rowsPerPage, setRowsPerPage] = useState(50);
  const brandButtonRef = useRef<HTMLButtonElement>(null);
  const leaderButtonRef = useRef<HTMLButtonElement>(null);
  const walletTypeButtonRef = useRef<HTMLButtonElement>(null);
  const walletStatusButtonRef = useRef<HTMLButtonElement>(null);
  const tableScrollRef = useRef<HTMLDivElement>(null);
  const [isScrolled, setIsScrolled] = useState(false);
  const [isHScrolled, setIsHScrolled] = useState(false);

  useEffect(() => {
    const el = tableScrollRef.current;
    if (!el) return;
    const handleScroll = () => {
      setIsScrolled(el.scrollTop > 0);
      setIsHScrolled(el.scrollLeft > 0);
    };
    handleScroll();
    el.addEventListener('scroll', handleScroll, { passive: true });
    const resizeObserver = new ResizeObserver(handleScroll);
    resizeObserver.observe(el);
    return () => {
      el.removeEventListener('scroll', handleScroll);
      resizeObserver.disconnect();
    };
  }, []);

  const handlePageSizeChange = useCallback((size: number) => {
    setRowsPerPage(size);
    setPage(1);
  }, []);

  const clearAllFilters = useCallback(() => {
    setSearchTerm('');
    setLeaderFilter({});
    setBrandFilter({});
    setWalletTypeFilter({});
    setWalletStatusFilter(Object.fromEntries(WALLET_STATUS_OPTIONS.map((status) => [status, true])));
  }, []);

  // Toolbar's own "Reset All Filters" button — filters only, deliberately
  // leaves searchTerm untouched (unlike clearAllFilters above, used by the
  // empty-state's "Clear Filters" action where clearing search too makes
  // sense). Also closes any open filter dropdown, per spec.
  const resetAllFilters = useCallback(() => {
    setBrandFilter({});
    setLeaderFilter({});
    setWalletTypeFilter({});
    setWalletStatusFilter(Object.fromEntries(WALLET_STATUS_OPTIONS.map((status) => [status, true])));
    setBrandMenuOpen(false);
    setLeaderMenuOpen(false);
    setWalletTypeMenuOpen(false);
    setWalletStatusMenuOpen(false);
  }, []);

  // ---- Server paging ----
  // Pages are cached by their query string; after a page shows, the NEXT page
  // is fetched in the background so "Next" opens instantly. Refresh and
  // uploads clear the cache (generation bump) and recompute (fresh=1).
  const pageCacheRef = useRef(new Map<string, CoBalanceTableResponse>());
  const inflightRef = useRef(new Map<string, Promise<CoBalanceTableResponse>>());
  const genRef = useRef(0);
  const freshRef = useRef(false);
  const [reloadTick, setReloadTick] = useState(0);
  const [pageLoading, setPageLoading] = useState(false);

  const getPage = useCallback((key: string, fresh = false): Promise<CoBalanceTableResponse> => {
    if (!fresh) {
      const hit = pageCacheRef.current.get(key);
      if (hit) return Promise.resolve(hit);
      const pending = inflightRef.current.get(key);
      if (pending) return pending;
    }
    const gen = genRef.current;
    const request = (async () => {
      const res = await fetch(`/api/v2/agentbal/table?${key}${fresh ? '&fresh=1' : ''}`);
      await assertAllOk([res]);
      const body: CoBalanceTableResponse = await res.json();
      if (gen === genRef.current) {
        const cache = pageCacheRef.current;
        if (cache.size >= 40) {
          const oldest = cache.keys().next().value;
          if (oldest !== undefined) cache.delete(oldest);
        }
        cache.set(key, body);
      }
      return body;
    })();
    inflightRef.current.set(key, request);
    request
      .finally(() => {
        if (inflightRef.current.get(key) === request) inflightRef.current.delete(key);
      })
      .catch(() => {});
    return request;
  }, []);

  // Search waits 300ms after the last keystroke before asking the server.
  const [searchQuery, setSearchQuery] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setSearchQuery(searchTerm), 300);
    return () => clearTimeout(timer);
  }, [searchTerm]);

  // Any search / filter / sort change goes back to page 1 — done during
  // render (not in an effect) so a request for the old page number is never sent.
  const filtersKey = JSON.stringify([searchQuery, leaderFilter, brandFilter, walletStatusFilter, walletTypeFilter, sortColumn, sortDirection]);
  const [pageFiltersKey, setPageFiltersKey] = useState(filtersKey);
  if (pageFiltersKey !== filtersKey) {
    setPageFiltersKey(filtersKey);
    setPage(1);
  }

  const presentWalletStatuses = data?.options.walletStatuses;
  const queryKey = useMemo(() => {
    const unchecked = (record: Record<string, boolean>) =>
      Object.keys(record).filter((key) => record[key] === false).sort();
    const statuses = presentWalletStatuses ?? WALLET_STATUS_OPTIONS;
    const query: CoBalanceQuery = {
      search: searchQuery,
      exLeaders: unchecked(leaderFilter),
      exBrands: unchecked(brandFilter),
      exWalletTypes: unchecked(walletTypeFilter),
      walletStatuses: statuses.some((status) => !walletStatusFilter[status])
        ? statuses.filter((status) => walletStatusFilter[status])
        : null,
      sort: sortColumn,
      dir: sortDirection,
      page,
      size: rowsPerPage,
    };
    return coQueryToParams(query).toString();
  }, [searchQuery, leaderFilter, brandFilter, walletTypeFilter, walletStatusFilter, presentWalletStatuses, sortColumn, sortDirection, page, rowsPerPage]);

  useEffect(() => {
    let cancelled = false;
    const requested = new URLSearchParams(queryKey);
    const show = (result: CoBalanceTableResponse) => {
      setData(result);
      setError(null);
      // Server clamps a page past the end (e.g. after a filter shrank the list).
      if (String(result.page) !== requested.get('page')) setPage(result.page);
      if (result.page * Number(requested.get('size')) < result.total) {
        const next = new URLSearchParams(queryKey);
        next.set('page', String(result.page + 1));
        getPage(next.toString()).catch(() => {});
      }
    };
    const cached = freshRef.current ? undefined : pageCacheRef.current.get(queryKey);
    if (cached) {
      show(cached);
      setLoading(false);
      setPageLoading(false);
      return;
    }
    // Next tick: a filter change also resets the page to 1 in the same
    // commit, so the stale-page request is dropped before it is sent.
    const timer = setTimeout(() => {
      setPageLoading(true);
      const fresh = freshRef.current;
      freshRef.current = false;
      getPage(queryKey, fresh)
        .then((result) => {
          if (!cancelled) show(result);
        })
        .catch((err) => {
          if (!cancelled) setError(classifyFetchError(err instanceof Error ? err.message : String(err)));
        })
        .finally(() => {
          if (cancelled) return;
          setLoading(false);
          setPageLoading(false);
          setSpinning(false);
        });
    }, 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [queryKey, reloadTick, getPage]);

  // Every shop code, only for the Balance Limit upload's roster check —
  // fetched when that wizard opens.
  const [roster, setRoster] = useState<string[] | null>(null);
  useEffect(() => {
    if (!balanceLimitModalOpen || roster !== null) return;
    let cancelled = false;
    fetch('/api/v2/agentbal/table?roster=1')
      .then(async (res) => {
        await assertAllOk([res]);
        const body: { roster: string[] } = await res.json();
        if (!cancelled) setRoster(body.roster);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [balanceLimitModalOpen, roster]);

  // Refresh button, error Retry, and after every upload: drop cached pages
  // and recompute on the server.
  const refreshData = useCallback(() => {
    genRef.current += 1;
    pageCacheRef.current.clear();
    inflightRef.current.clear();
    freshRef.current = true;
    setRoster(null);
    setSpinning(true);
    setLoading(true);
    setReloadTick((tick) => tick + 1);
  }, []);


  useEffect(() => {
    setMounted(true);
    const saved = getPreference<Record<string, boolean> | null>(COLUMN_VISIBILITY_STORAGE_KEY, null);
    if (!saved) return;
    setColumnDefs((current) =>
      current.map((col) => (col.key in saved ? { ...col, visible: saved[col.key] } : col))
    );
  }, []);

  useEffect(() => {
    if (!mounted) return;
    const visibility = Object.fromEntries(columnDefs.map((col) => [col.key, col.visible])) as Record<ColumnKey, boolean>;
    setPreference(COLUMN_VISIBILITY_STORAGE_KEY, visibility);
  }, [columnDefs, mounted]);

  // Gated on `mounted` so the very first paint never shows the all-visible
  // DEFAULT_COLUMNS set before the saved preference has been read (same
  // reload-flash fix as Settlement's).
  const visibleColumns = useMemo(
    () => (mounted ? columnDefs : []).filter((col) => col.visible),
    [columnDefs, mounted]
  );
  // Backward-compatible lookup so existing `columnVisibility[key]`/`.key`
  // reads elsewhere in this file (mobile card view, etc.) keep working
  // unchanged against the new stateful columnDefs.
  const columnVisibility = useMemo(
    () => Object.fromEntries(columnDefs.map((col) => [col.key, col.visible])) as Record<ColumnKey, boolean>,
    [columnDefs]
  );

  // Option lists come from the server (over ALL shops); counts are faceted
  // there (search + the other filters), same rules as before.
  const walletStatusOptions = useMemo(() => data?.options.walletStatuses ?? [], [data]);

  const anyWalletStatusUnchecked = walletStatusOptions.some((status) => !walletStatusFilter[status]);
  const selectedWalletStatusCount = walletStatusOptions.filter((status) => walletStatusFilter[status]).length;

  const leaderOptions = useMemo(() => data?.options.leaders ?? [], [data]);

  const isLeaderChecked = (name: string) => leaderFilter[name] !== false;
  const anyLeaderUnchecked = leaderOptions.some((name) => !isLeaderChecked(name));
  const selectedLeaderCount = leaderOptions.filter((name) => isLeaderChecked(name)).length;

  const brandOptions = useMemo(() => data?.options.brands ?? [], [data]);

  const isBrandChecked = (name: string) => brandFilter[name] !== false;
  const anyBrandUnchecked = brandOptions.some((name) => !isBrandChecked(name));
  const selectedBrandCount = brandOptions.filter((name) => isBrandChecked(name)).length;

  const walletTypeOptions = WALLET_TYPE_FILTER_LABELS;

  const isWalletTypeChecked = (name: string) => walletTypeFilter[name] !== false;
  const anyWalletTypeUnchecked = walletTypeOptions.some((name) => !isWalletTypeChecked(name));
  const selectedWalletTypeCount = walletTypeOptions.filter((name) => isWalletTypeChecked(name)).length;

  const anyFilterActive = anyBrandUnchecked || anyLeaderUnchecked || anyWalletTypeUnchecked || anyWalletStatusUnchecked;

  const facets = data?.facets;
  const leaderFilterOptions = useMemo(
    () => leaderOptions.map((name) => ({ value: name, label: toProperCase(name), count: facets?.leader[name] ?? 0 })),
    [leaderOptions, facets]
  );
  const brandFilterOptions = useMemo(
    () => brandOptions.map((name) => ({ value: name, label: name, count: facets?.brand[name] ?? 0 })),
    [brandOptions, facets]
  );
  const walletStatusFilterOptions = useMemo(
    () => walletStatusOptions.map((status) => ({ value: status, label: status, count: facets?.walletStatus[status] ?? 0 })),
    [walletStatusOptions, facets]
  );
  const walletTypeFilterOptions = useMemo(
    () => walletTypeOptions.map((name) => ({ value: name, label: name, count: facets?.walletType[name] ?? 0 })),
    [walletTypeOptions, facets]
  );

  // Hero + grid KPI cards (Running Balance hero with vs-Opening delta +
  // Discrepancy; Total DP, SDP, Total WD, Actual Balance, Top Up, Settlement)
  // — totals computed on the server over EVERY matching shop, not the page.
  const kpis: CoKpis = data?.kpis ?? EMPTY_KPIS;

  const totalRows = data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalRows / rowsPerPage));
  const currentPage = Math.min(data?.page ?? page, totalPages);
  const startIndex = (currentPage - 1) * rowsPerPage;
  const endIndex = startIndex + rowsPerPage;
  const pagedRows = data?.rows ?? EMPTY_ROWS;

  const [exporting, setExporting] = useState(false);
  const handleExport = useCallback(async () => {
    if (exporting) return;
    // Every matching shop in the current sort, fetched only when Export is
    // pressed (the page itself only holds one page of rows).
    let exportRows: MergedRow[];
    setExporting(true);
    try {
      const params = new URLSearchParams(queryKey);
      params.set('export', '1');
      const res = await fetch(`/api/v2/agentbal/table?${params.toString()}`);
      await assertAllOk([res]);
      exportRows = ((await res.json()) as { rows: MergedRow[] }).rows;
    } catch {
      window.alert('Export failed. Please try again.');
      return;
    } finally {
      setExporting(false);
    }
    const getExportValue = (row: MergedRow, key: ColumnKey) => {
      switch (key) {
        case 'brand':
          return row.brand;
        case 'leader':
          return row.leader;
        case 'walletName':
          return row.agentName;
        case 'walletType':
          return row.walletType;
        case 'sdp':
          return exportNum(parseNumber(row.sdp));
        case 'opening':
          return exportNum(parseNumber(row.openingBal));
        case 'totalDP':
          return exportNum(row.agentTotalDP);
        case 'totalWD':
          return exportNum(row.agentTotalWD);
        case 'topUp':
          return exportNum(row.totalTopUp);
        case 'settlement':
          return exportNum(row.totalStlm);
        case 'companyBalance':
          return exportNum(row.runningBalance);
        case 'balanceInside':
          return exportNum(row.balanceInside);
        case 'agentWithdrawal':
          return exportNum(row.agentWithdrawal);
        case 'sdpVsBalance':
          return row.sdpVsBalance > 0 ? Math.abs(row.sdpVsBalance) : 0;
        case 'walletStatus':
          return row.walletStatus;
      }
    };

    const headers = visibleColumns.map((col) => col.label);
    const sheetRows = exportRows.map((row) => visibleColumns.map((col) => getExportValue(row, col.key)));

    const worksheet = XLSX.utils.aoa_to_sheet([headers, ...sheetRows]);
    worksheet['!cols'] = headers.map(() => ({ wch: 16 }));

    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Agent Balance');

    const now = new Date();
    const datePart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const timePart = `${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}`;
    XLSX.writeFile(workbook, `SSP1_BALANCES_SUMMARY_${datePart}_${timePart}.xlsx`);
  }, [exporting, queryKey, visibleColumns]);

  return (
    <div className={`balance-page h-screen w-full flex flex-col overflow-hidden bg-background text-foreground transition-colors duration-300 dark:bg-[#0A0C11] ${manrope.variable} ${spaceGrotesk.variable}`}>
      {/* Page-scoped font override (Manrope/Space Grotesk, matching Daily
          Txn Entry's own treatment) — cascades down through SettlementHeader
          too even though that component is shared/universal, since it sets
          no font-family of its own. Every other page using SettlementHeader
          stays on Inter, unaffected. */}
      <style>{`
        .balance-page {
          font-family: var(--font-manrope), ui-sans-serif, system-ui, sans-serif;
        }
        .balance-page .tabular-nums {
          font-family: var(--font-space-grotesk), ui-monospace, monospace;
        }
      `}</style>
      <SettlementHeader
        icon={Wallet}
        title="Balance"
        isRefreshing={spinning}
        onRefresh={refreshData}
        titleExtra={
          lastBalanceLimitUpload && (
            <span className="hidden text-[10.5px] text-muted-foreground sm:inline">
              Last Update: <span className="font-[500]! tabular-nums">{lastBalanceLimitUpload.toLocaleTimeString('en-US', { timeZone: 'Asia/Manila', hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true })}</span>
            </span>
          )
        }
      />

      {/* px-4 md:px-[28px] + the inner mx-auto max-w-[1400px] wrapper (no
          padding of its own) copies Daily Txn Entry's own <main> classes
          and nesting order exactly (app/daily-txn-entry/page.tsx), matching
          Top Up (app/topup/page.tsx) — same container size/placement. No pt
          here — SettlementHeader's switcher row already owns that spacing
          (py-4, symmetric top/bottom around the pills) on every page that
          shows it, this one included. */}
      <main className="flex-1 flex flex-col overflow-hidden px-4 pb-6 md:px-[28px] md:pb-8">
        <div className="mx-auto flex w-full max-w-[1400px] flex-1 flex-col min-h-0">

        {error && <ConnectionErrorState error={error} onRetry={refreshData} />}

        {!error && (
          <DataTable>
            {/* Hero + grid KPI cards — ported from Daily Txn Entry's own
                PgBalanceCard (hero) + StatCard (grid) layout exactly
                (app/daily-txn-entry/page.tsx), per explicit
                instruction/reference screenshot. Running Balance is the
                hero (biggest figure); Total DP, SDP, Total WD, Actual
                Balance, Top Up, Settlement fill the 3 stacked-pair columns
                alongside it. Still living INSIDE the same bordered card as
                the toolbar/table (border-b divider), not a separate
                full-width band above <main>. */}
            <div className="shrink-0 border-b border-border p-[10px]">
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-4">
                {loading ? (
                  <>
                    <div className="rounded-lg border border-border bg-white p-2.5 dark:bg-[#12151D]">
                      <div className="kpi-skeleton-bar kpi-skeleton-label" />
                      <div className="kpi-skeleton-bar kpi-skeleton-value" />
                      <div className="kpi-skeleton-bar mt-2" style={{ height: 14, width: '50%' }} />
                    </div>
                    {Array.from({ length: 3 }).map((_, i) => (
                      <div key={i} className="flex flex-col gap-1.5">
                        <div className="flex-1 rounded-lg border border-border bg-white p-2.5 dark:bg-[#12151D]">
                          <div className="kpi-skeleton-bar kpi-skeleton-label" />
                          <div className="kpi-skeleton-bar kpi-skeleton-value" />
                        </div>
                        <div className="flex-1 rounded-lg border border-border bg-white p-2.5 dark:bg-[#12151D]">
                          <div className="kpi-skeleton-bar kpi-skeleton-label" />
                          <div className="kpi-skeleton-bar kpi-skeleton-value" />
                        </div>
                      </div>
                    ))}
                  </>
                ) : (
                  <>
                    <HeroStatCard label="Running Balance" value={kpis.totalRunningBalance} openingValue={kpis.totalOpening} discrepancy={kpis.totalAgentWithdrawal} />
                    <div className="flex flex-col gap-1.5">
                      <GridStatCard label="Total DP" value={kpis.totalDP} />
                      <GridStatCard label="SDP" value={kpis.totalSdp} />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <GridStatCard label="Total WD" value={kpis.totalWD} variant="deduction" />
                      <GridStatCard label="Actual Balance" value={kpis.totalBalanceInside} />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <GridStatCard label="Top Up" value={kpis.totalTopUp} />
                      <GridStatCard label="Settlement" value={kpis.totalSettlement} variant="deduction" />
                    </div>
                  </>
                )}
              </div>
            </div>
            {/* Toolbar merged back into the table's own card (shares its
                border/rounded corners via a bottom divider), per explicit
                instruction — not a separate detached card. */}
            <div className="flex shrink-0 flex-nowrap items-center overflow-x-auto border-b border-[#E5E7EB] px-[13px] py-[10px] dark:border-[#262B38]">
              {/* Filters first (left), then Search (flex-1, fills the
                  middle), then Actions last (right) — Actions moved back to
                  the right per explicit instruction; Search keeps its
                  flex-1 grow/shrink behavior from the previous change. */}
              {loading ? (
                <div className="mr-[10px] flex shrink-0 items-center gap-[10px]">
                  <div className="h-8 w-8 shrink-0 dt-skeleton rounded-[10px] xl:w-[74px]" />
                  <div className="h-8 w-8 shrink-0 dt-skeleton rounded-[10px] xl:w-[80px]" />
                  <div className="h-8 w-8 shrink-0 dt-skeleton rounded-[10px] xl:w-[104px]" />
                  <div className="h-8 w-8 shrink-0 dt-skeleton rounded-[10px] xl:w-[112px]" />
                  <div className="h-8 w-8 shrink-0 dt-skeleton rounded-[10px]" />
                </div>
              ) : (
                <div className="mr-[10px] flex shrink-0 items-center gap-[10px]">
                  <div className="relative">
                    <FilterTriggerButton
                      label="Brand"
                      icon={Tag}
                      anyUnchecked={anyBrandUnchecked}
                      selectedCount={selectedBrandCount}
                      menuOpen={brandMenuOpen}
                      buttonRef={brandButtonRef}
                      onClick={() => setBrandMenuOpen((current) => !current)}
                    />
                    <FilterDropdown
                      open={brandMenuOpen}
                      onOpenChange={setBrandMenuOpen}
                      anchorRef={brandButtonRef}
                      options={brandFilterOptions}
                      selected={brandFilter}
                      onChange={setBrandFilter}
                    />
                  </div>
                  <div className="relative">
                    <FilterTriggerButton
                      label="Leader"
                      icon={User}
                      anyUnchecked={anyLeaderUnchecked}
                      selectedCount={selectedLeaderCount}
                      menuOpen={leaderMenuOpen}
                      buttonRef={leaderButtonRef}
                      onClick={() => setLeaderMenuOpen((current) => !current)}
                    />
                    <FilterDropdown
                      open={leaderMenuOpen}
                      onOpenChange={setLeaderMenuOpen}
                      anchorRef={leaderButtonRef}
                      options={leaderFilterOptions}
                      selected={leaderFilter}
                      onChange={setLeaderFilter}
                    />
                  </div>
                  <div className="relative">
                    <FilterTriggerButton
                      label="Wallet Type"
                      icon={Wallet}
                      anyUnchecked={anyWalletTypeUnchecked}
                      selectedCount={selectedWalletTypeCount}
                      menuOpen={walletTypeMenuOpen}
                      buttonRef={walletTypeButtonRef}
                      onClick={() => setWalletTypeMenuOpen((current) => !current)}
                    />
                    <FilterDropdown
                      open={walletTypeMenuOpen}
                      onOpenChange={setWalletTypeMenuOpen}
                      anchorRef={walletTypeButtonRef}
                      options={walletTypeFilterOptions}
                      selected={walletTypeFilter}
                      onChange={setWalletTypeFilter}
                    />
                  </div>
                  <div className="relative">
                    <FilterTriggerButton
                      label="Wallet Status"
                      icon={Shield}
                      anyUnchecked={anyWalletStatusUnchecked}
                      selectedCount={selectedWalletStatusCount}
                      menuOpen={walletStatusMenuOpen}
                      buttonRef={walletStatusButtonRef}
                      onClick={() => setWalletStatusMenuOpen((current) => !current)}
                    />
                    <FilterDropdown
                      open={walletStatusMenuOpen}
                      onOpenChange={setWalletStatusMenuOpen}
                      anchorRef={walletStatusButtonRef}
                      options={walletStatusFilterOptions}
                      selected={walletStatusFilter}
                      onChange={setWalletStatusFilter}
                    />
                  </div>
                  <ResetFiltersButton anyFilterActive={anyFilterActive} onClick={resetAllFilters} />
                </div>
              )}

              <div className="flex h-8 flex-1 min-w-[200px] items-center gap-[6px] rounded-full border border-[#E5E7EB] bg-white px-[13px] transition-colors focus-within:border-[var(--ui-accent)] focus-within:ring-2 focus-within:ring-[var(--ui-accent)]/20 dark:border-[#262B38] dark:bg-[#12151D]">
                {loading ? (
                  <div className="dt-skeleton h-[10px] w-32 rounded-md" />
                ) : (
                  <>
                    <Search size={13} className="shrink-0 text-[#475569] dark:text-[#9CA3AF]" />
                    <input
                      value={searchTerm}
                      onChange={(event) => setSearchTerm(event.target.value)}
                      className="flex-1 bg-transparent text-[11px] font-normal text-[#111827] placeholder:text-[#94A3B8] outline-none border-none dark:text-[#E5E7EB]"
                      placeholder="Search for anything"
                    />
                  </>
                )}
              </div>

              {loading ? (
                <div className="ml-[10px] flex shrink-0 items-center gap-[10px]">
                  <div className="h-8 w-8 shrink-0 dt-skeleton rounded-[10px] xl:w-[74px]" />
                  <div className="h-8 w-8 shrink-0 dt-skeleton rounded-[10px] xl:w-[74px]" />
                  <div className="h-8 w-8 shrink-0 dt-skeleton rounded-[10px]" />
                  <div className="h-8 w-8 shrink-0 dt-skeleton rounded-[10px]" />
                </div>
              ) : (
                <div className="ml-[10px] flex shrink-0 items-center gap-[10px]">
                  {canUpload && (
                    <div className="relative">
                      <button type="button" ref={uploadButtonRef} onClick={() => { setUploadSwapping(false); setBalanceLimitModalOpen(true); }} aria-label="Upload Balance Limit" {...uploadTooltip.handlers} className={ICON_BUTTON}>
                        <Upload size={13} />
                        <span className="hidden xl:inline">Upload</span>
                      </button>
                      {uploadTooltip.rendered && <Tooltip label="Upload Balance Limit" open={uploadTooltip.open} pos={uploadTooltip.pos} onlyWhenCompact />}
                    </div>
                  )}
                  <div className="relative">
                    <button type="button" ref={exportButtonRef} onClick={handleExport} aria-label="Export to Excel" {...exportTooltip.handlers} className={ICON_BUTTON}>
                      <Download size={13} />
                      <span className="hidden xl:inline">Export</span>
                    </button>
                    {exportTooltip.rendered && <Tooltip label="Export" open={exportTooltip.open} pos={exportTooltip.pos} onlyWhenCompact />}
                  </div>
                  <div className="relative">
                    <button
                      type="button"
                      ref={columnsButtonRef}
                      onClick={() => setColumnsMenuOpen((current) => !current)}
                      aria-haspopup="true"
                      aria-expanded={columnsMenuOpen}
                      aria-controls="agentbal-columns-popover"
                      aria-label="Columns"
                      {...columnsTooltip.handlers}
                      className={ICON_ONLY_BUTTON}
                    >
                      <Columns3 size={13} />
                    </button>
                    {columnsTooltip.rendered && <Tooltip label="Columns" open={columnsTooltip.open} pos={columnsTooltip.pos} />}
                    <ColumnsDropdown
                      id="agentbal-columns-popover"
                      open={columnsMenuOpen}
                      onOpenChange={setColumnsMenuOpen}
                      anchorRef={columnsButtonRef}
                      columns={columnDefs}
                      onToggle={(key) => setColumnDefs((current) => current.map((c) => (c.key === key ? { ...c, visible: !c.visible } : c)))}
                      onRestoreDefaults={() => setColumnDefs(DEFAULT_COLUMNS.map((col) => ({ ...col })))}
                    />
                  </div>
                </div>
              )}
            </div>
            <div className="relative hidden flex-1 min-h-0 sm:block">
              {/* Overlay, not in-flow — centers on this outer (bounded,
                  non-scrolling) container instead of the table's own
                  horizontally-scrollable content width. See
                  TableLoadingSpinner's own comment for why that distinction
                  matters once a table has enough columns to overflow. */}
              {(loading || pageLoading) && <TableLoadingSpinner overlay />}
              <div
                ref={tableScrollRef}
                className={`dt-scroll h-full ${
                  loading ? 'overflow-hidden pointer-events-none' : 'overflow-y-auto overflow-x-auto pointer-events-auto'
                }`}
              >
              <table className="w-full text-xs">
                <thead className={`sticky top-0 z-[50] bg-[#FAFBFC] dark:bg-[#0E1119] border-b border-[#E2E8F0] dark:border-[#262B38] transition-shadow duration-150 ease-out ${
                  isScrolled ? 'shadow-[0_2px_4px_rgba(15,23,42,0.1)] dark:shadow-[0_2px_4px_rgba(0,0,0,0.35)]' : ''
                }`}>
                  <tr className="h-[38px]">
                    {visibleColumns.map((col) => (
                      <th
                        key={col.key}
                        style={colWidthsPx[col.key] ? { width: colWidthsPx[col.key], minWidth: colWidthsPx[col.key] } : undefined}
                        className={headerCellClasses(col.key, sortColumn === col.key)}>
                        {/* Header shimmers along with the body during
                            loading, per explicit instruction — reverses the
                            earlier "headers are never placeholders" spec. */}
                        {loading ? (
                          <div
                            className={`h-[10px] w-3/5 max-w-[58px] dt-skeleton rounded-md ${
                              col.align === 'right' ? 'ml-auto' : col.align === 'center' ? 'mx-auto' : ''
                            }`}
                          />
                        ) : col.sortable ? (
                          <button
                            type="button"
                            onClick={() => {
                              if (sortColumn === col.key) {
                                setSortDirection((current) => current === 'asc' ? 'desc' : 'asc');
                              } else {
                                setSortColumn(col.key);
                                setSortDirection('asc');
                              }
                            }}
                            className={`group/sort flex w-full items-center whitespace-nowrap transition-[opacity,transform] duration-150 ease-out hover:opacity-80 active:scale-[0.98] ${
                              col.align === 'right' ? 'justify-end' : col.align === 'center' ? 'justify-center' : 'justify-start gap-1.5'
                            }`}
                          >
                            {col.align === 'right' || col.align === 'center' ? (
                              // Right/center-aligned columns: the label sits in
                              // its own relatively-positioned wrapper sized to
                              // its own text only, so justify-end/center
                              // aligns THAT (the label alone) — matching where
                              // the data below it lines up. The icon is
                              // pulled out with position:absolute so it never
                              // contributes to the wrapper's width; without
                              // this, the icon (not the label) ends up at the
                              // true right/center edge, leaving the label
                              // text itself misaligned with the data under it
                              // (verified live: icon's edge matched the data
                              // column's edge exactly, label's did not).
                              <span className="relative inline-flex items-center">
                                {col.label}
                                <span className={`absolute left-full ml-1.5 flex items-center ${sortColumn === col.key ? '' : 'opacity-60 transition-opacity duration-150 group-hover/sort:opacity-100'}`}>
                                  <SortIcon active={sortColumn === col.key} direction={sortDirection} />
                                </span>
                              </span>
                            ) : (
                              <>
                                <span>{col.label}</span>
                                <span className={sortColumn === col.key ? '' : 'opacity-60 transition-opacity duration-150 group-hover/sort:opacity-100'}>
                                  <SortIcon active={sortColumn === col.key} direction={sortDirection} />
                                </span>
                              </>
                            )}
                          </button>
                        ) : (
                          col.label
                        )}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody
                  className={
                    rowsPhase === 'table'
                      ? 'opacity-100 transition-opacity duration-200 ease-out'
                      : rowsPhase === 'fadingOut'
                      ? 'opacity-0 transition-opacity duration-[120ms] ease-out'
                      : 'opacity-100'
                  }
                >
                  {rowsPhase !== 'table' ? (
                    // Empty — the loading indicator is the overlay spinner
                    // on the outer container above, not row content here.
                    null
                  ) : pagedRows.length > 0 ? pagedRows.map((row, i) => {
                    return (
                      <tr
                        key={row.agentName || i}
                        className="dt-row-stagger-in border-b border-[#ECEFF3] last:border-0 dark:border-[#1A1E29] transition-colors duration-150 ease-out hover:bg-slate-50 dark:hover:bg-slate-800"
                        style={{ '--stagger-delay': `${Math.min(i, 12) * 30}ms` } as CSSProperties}
                      >
                        {visibleColumns.map((col) => renderCell(row, col.key, colWidthsPx))}
                      </tr>
                    );
                  }) : (
                    <tr>
                      <td colSpan={Math.max(visibleColumns.length, 1)}>
                        <EmptyState
                          title="No matching accounts found"
                          description="Try adjusting your search or filters."
                          action={
                            <button type="button" onClick={clearAllFilters} className={GHOST_BUTTON}>
                              Clear Filters
                            </button>
                          }
                        />
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
              </div>
              {!loading && isHScrolled && (
                <div className="pointer-events-none absolute inset-y-0 left-0 z-[55] w-6 bg-gradient-to-r from-white to-transparent dark:from-[#12151D] transition-opacity duration-150 ease-out" />
              )}
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto sm:hidden">
              <div className="flex flex-col gap-2 p-3">
                {loading ? (
                  <TableLoadingSpinner minHeight={8 * 78} />
                ) : pagedRows.length > 0 ? (
                  pagedRows.map((row, i) => {
                    const showName = columnVisibility.walletName;
                    const showBrand = columnVisibility.brand;
                    const showStatus = columnVisibility.walletStatus;
                    const showBalance = columnVisibility.companyBalance;
                    const subtitle = [
                      columnVisibility.leader ? toProperCase(row.leader) : null,
                      columnVisibility.walletType && row.walletType !== '−' ? row.walletType : null,
                    ].filter(Boolean).join(' · ');
                    const hasHeader = showName || showBrand || showStatus || !!subtitle;

                    const gridFields = BALANCE_GRID_ORDER.filter((key) => columnVisibility[key]);

                    return (
                      <div
                        key={row.agentName || i}
                        className="dt-row-stagger-in rounded-xl border-[0.5px] border-border bg-white p-4 dark:bg-[#12151D]"
                        style={{ '--stagger-delay': `${Math.min(i, 12) * 30}ms` } as CSSProperties}
                      >
                        {hasHeader && (
                          <div className="flex items-start justify-between gap-2 border-b border-border pb-3">
                            <div className="min-w-0">
                              {showName && <p className="truncate text-base font-bold text-foreground">{row.agentName}</p>}
                              {subtitle && <p className="truncate text-[12px] text-muted-foreground">{subtitle}</p>}
                            </div>
                            <div className="flex shrink-0 items-center gap-1.5">
                              {showBrand && (
                                <span className="rounded-full border-[0.5px] border-border px-2.5 py-0.5 text-[11px] text-muted-foreground">
                                  {row.brand}
                                </span>
                              )}
                              {showStatus && (
                                <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${walletStatusBadgeClasses(row.walletStatus)}`}>
                                  {row.walletStatus}
                                </span>
                              )}
                            </div>
                          </div>
                        )}

                        {showBalance && (
                          <div className={`flex items-center justify-between ${hasHeader ? 'pt-3' : ''}`}>
                            <span className="text-[12px] text-muted-foreground">Company Balance</span>
                            <span className={`text-xl font-bold tabular-nums ${row.runningBalance < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-foreground'}`}>{displayNum(row.runningBalance)}</span>
                          </div>
                        )}

                        {gridFields.length > 0 && (
                          <div className={`grid grid-cols-3 gap-x-3 gap-y-3 ${(hasHeader || showBalance) ? 'mt-3' : ''}`}>
                            {gridFields.map((key) => {
                              const col = columnDefs.find((c) => c.key === key)!;
                              const { value, className } = mobileCardFieldValue(row, key);
                              return (
                                <div key={key}>
                                  <p className="text-[11px] text-muted-foreground">{col.label}</p>
                                  <p className={`mt-0.5 text-[13px] font-semibold tabular-nums ${className}`}>{value}</p>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })
                ) : (
                  <EmptyState
                    title="No matching accounts found"
                    description="Try adjusting your search or filters."
                    action={
                      <button type="button" onClick={clearAllFilters} className={GHOST_BUTTON}>
                        Clear Filters
                      </button>
                    }
                  />
                )}
              </div>
            </div>

            {!loading && (
              <CompactTableFooter
                recordCountText={
                  totalRows === 0
                    ? 'Showing 0 of 0 Accounts'
                    : `Showing ${startIndex + 1}–${Math.min(endIndex, totalRows)} of ${totalRows} Accounts`
                }
                currentPage={currentPage}
                totalPages={totalPages}
                onPageChange={setPage}
                pageSize={rowsPerPage}
                pageSizeOptions={PAGE_SIZE_OPTIONS}
                onPageSizeChange={handlePageSizeChange}
                totalRecords={totalRows}
                variant="premium"
              />
            )}
          </DataTable>
        )}
        </div>
      </main>

      <BalanceLimitUploadModal
        isOpen={balanceLimitModalOpen}
        onClose={() => { setUploadSwapping(false); setBalanceLimitModalOpen(false); }}
        instant={uploadSwapping}
        product="cashout"
        agentRoster={roster ?? EMPTY_ROSTER}
        accentButtonClassName="bg-indigo-600 hover:bg-indigo-700"
        onImported={refreshData}
        onTickEstimate={() => { setUploadSwapping(true); setBalanceLimitModalOpen(false); setEstimateOpeningOpen(true); }}
      />

      <BulkImportModal
        isOpen={estimateOpeningOpen}
        onClose={() => { setUploadSwapping(false); setEstimateOpeningOpen(false); }}
        instant={uploadSwapping}
        moduleLabel="Opening Balance"
        templateModule="openingCashout"
        moduleKind="opening"
        accentButtonClassName="bg-indigo-600 hover:bg-indigo-700"
        brandOptions={[]}
        walletOptions={[]}
        agentRoster={[]}
        allowEstimateMode
        estimateApiBasePath="/api/opening"
        estimateExtractShopName={extractRealShopName}
        onImported={refreshData}
        onUntickEstimate={() => { setUploadSwapping(true); setEstimateOpeningOpen(false); setBalanceLimitModalOpen(true); }}
      />
    </div>
  );
}