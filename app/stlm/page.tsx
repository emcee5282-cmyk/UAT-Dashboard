'use client';

import { useEffect, useState, useCallback, useMemo, useRef, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import {
  Search,
  ChevronUp,
  ChevronDown,
  ChevronsUpDown,
  Download,
  ArrowLeftRight,
  RefreshCw,
  MoreVertical,
  Copy,
  Columns3,
  Pencil,
  Eye,
  Trash2,
  Inbox,
  Tag,
  User,
  Wallet as WalletIcon,
  FilterX,
  Upload,
  Plus,
  CheckSquare,
  X,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { Manrope, Space_Grotesk } from 'next/font/google';
import SettlementHeader from '../components/SettlementHeader';
import ConnectionErrorState from '../components/ConnectionErrorState';
import CompactTableFooter from '../components/CompactTableFooter';
import FilterDropdown from '../components/FilterDropdown';
import ColumnsDropdown from '../components/ColumnsDropdown';
import EmptyState from '../components/EmptyState';
import TableLoadingSpinner from '../components/TableLoadingSpinner';
import DataTable from '../components/DataTable';
import RecordFormModal, { type RecordFormField } from '../components/RecordFormModal';
import { deleteJson, deleteRowsOneByOne } from '@/app/lib/bulkDelete';
import ConfirmDeleteModal from '../components/ConfirmDeleteModal';
import { SETTLEMENT_BRAND_OPTIONS, CASHOUT_WALLET_OPTIONS, SETTLEMENT_REMARKS_SUGGESTIONS } from '../lib/settlementOptions';
import BulkImportModal from '../components/BulkImportModal';
import BulkEditModal, { type BulkEditUpdates } from '../components/BulkEditModal';
import { classifyFetchError, type ClassifiedError } from '../lib/errors';
import { displayNum, parseAmount, fmt, fmtAbbrev, exportNum } from '@/app/lib/format';
import { openingShopNames } from '@/app/lib/shopDisplayName';
import { getPreference, setPreference } from '../lib/preferences';
import DateRangeFilter, { presetOf, daysInRange, type DateRangeValue } from '../components/DateRangeFilter';
import { calculateColumnLayout, type ColumnLayout } from '../lib/columnLayout';
import { useCan } from '@/app/lib/auth/useSession';

// Page-scoped font override (Manrope for body/labels, Space Grotesk for
// tabular-nums), matching Daily Txn Entry's own treatment and Top Up's port
// of it (app/topup/page.tsx) — per explicit instruction, Settlement now
// matches Top Up's typeface exactly, not just its font SIZE. Every other
// page keeps Inter.
const manrope = Manrope({ subsets: ['latin'], variable: '--font-manrope', display: 'swap' });
const spaceGrotesk = Space_Grotesk({ subsets: ['latin'], variable: '--font-space-grotesk', display: 'swap' });

// Responsive action buttons (Refresh/Export/Columns) — icon+text when the
// viewport has room, collapsing to icon-only (40x40, no padding) once space
// gets tight. Copied verbatim from Balance (app/agentbal/page.tsx) so this
// page's toolbar matches its style/arrangement exactly, per explicit
// instruction.
// Compact sizing (matches Wallet Status/Transfer Queue/Top Up's own
// density): h-10/rounded-[12px]/text-[13px] scaled down to h-8/
// rounded-[10px]/text-[11px], gap-1.5 -> gap-[5px] — was left over at the
// old full size while those other pages had already migrated, per
// explicit instruction.
const ICON_BUTTON =
  'flex h-8 w-8 xl:w-auto shrink-0 items-center justify-center xl:justify-start gap-[5px] rounded-[10px] border border-[#E2E8F0] bg-white px-0 xl:px-[10px] text-[11px] font-medium text-[#475569] transition-[color,background-color,border-color,box-shadow,transform] duration-150 ease-[var(--ease-out-strong)] hover:border-[var(--ui-accent)] hover:bg-[#F1F5F9] active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ui-accent)] dark:border-[#262B38] dark:bg-[#12151D] dark:text-[#9CA3AF] dark:hover:bg-white/5';

// Always-icon-only variant (never shows a text label, unlike ICON_BUTTON's
// xl: breakpoint reveal) — Refresh/Columns per explicit instruction, tooltip
// carries the label instead.
const ICON_ONLY_BUTTON =
  'flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] border border-[#E2E8F0] bg-white text-[11px] font-medium text-[#475569] transition-[color,background-color,border-color,box-shadow,transform] duration-150 ease-[var(--ease-out-strong)] hover:border-[var(--ui-accent)] hover:bg-[#F1F5F9] active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ui-accent)] dark:border-[#262B38] dark:bg-[#12151D] dark:text-[#9CA3AF] dark:hover:bg-white/5';

// Same shell as ICON_ONLY_BUTTON, indigo text/icon instead of slate —
// Refresh only, per explicit instruction; Columns stays neutral.
const REFRESH_ICON_BUTTON =
  'flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] border border-[#E2E8F0] bg-white text-[11px] font-medium text-indigo-600 transition-[color,background-color,border-color,box-shadow,transform] duration-150 ease-[var(--ease-out-strong)] hover:border-[var(--ui-accent)] hover:bg-[#F1F5F9] active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ui-accent)] dark:border-[#262B38] dark:bg-[#12151D] dark:text-indigo-400 dark:hover:bg-white/5';

// Same shell as ICON_BUTTON — border, white bg, hover/active treatment all
// identical — with only the text/icon color swapped to indigo. Replaces the
// old solid-indigo-fill "+ Add" button per explicit instruction: no more
// filled CTA, just a colored label on the same neutral button shell as
// Refresh/Export/Columns.
const NEW_BUTTON =
  'flex h-8 w-8 xl:w-auto shrink-0 items-center justify-center xl:justify-start gap-[5px] rounded-[10px] border border-[#E2E8F0] bg-white px-0 xl:px-[10px] text-[11px] font-medium text-indigo-600 transition-[color,background-color,border-color,box-shadow,transform] duration-150 ease-[var(--ease-out-strong)] hover:border-[var(--ui-accent)] hover:bg-[#F1F5F9] active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ui-accent)] dark:border-[#262B38] dark:bg-[#12151D] dark:text-indigo-400 dark:hover:bg-white/5';

// Shared hover/focus-driven tooltip state — portal-rendered so it's never
// clipped by the toolbar's overflow-x-auto. Copied verbatim from Balance
// (app/agentbal/page.tsx) — page-local by established project convention.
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

// Dark, arrow-tipped, fade-in tooltip — same visual language as every
// toolbar button. `onlyWhenCompact` hides it once the button's own text
// label is visible (xl: breakpoint), showing it again only in icon-only mode.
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

// Toolbar filter trigger — Brand/Leader/Wallet. Trigger only; the panel
// beneath it is the shared FilterDropdown (app/components/FilterDropdown.tsx).
// Copied verbatim from Balance.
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

// "Reset All Filters" trigger — filled indigo icon once a filter is active.
// Copied verbatim from Balance.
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
        <FilterX size={16} fill={anyFilterActive ? 'currentColor' : 'none'} />
      </button>
      {tooltip.rendered && <Tooltip label="Reset all filters" open={tooltip.open} pos={tooltip.pos} />}
    </div>
  );
}

// Bulk Actions dropdown — appears alongside (never instead of) the
// standard toolbar per the bulk-selection spec: New/Upload/Export/Refresh/
// Columns stay exactly where they are; this is purely an added segment
// while 1+ rows are checked. Portal-rendered, same click-outside-close
// pattern as RowActionsCell's own kebab menu.
function BulkActionsMenu({
  count,
  onBulkEdit,
  onExportSelected,
  onClearSelection,
  onDeleteSelected,
}: {
  count: number;
  onBulkEdit: () => void;
  onExportSelected: () => void;
  onClearSelection: () => void;
  onDeleteSelected: () => void;
}) {
  const canEdit = useCan('page.settlement.bulkEdit');
  const canDelete = useCan('page.settlement.delete');
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ top: 0, left: 0 });
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (
        btnRef.current && !btnRef.current.contains(target) &&
        menuRef.current && !menuRef.current.contains(target)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [open]);

  return (
    <div className="flex items-center gap-2 dt-bar-fade-in">
      {/* Compact outlined chip — matches the rest of the toolbar's h-8/
          text-[11px]/bordered convention instead of an unbounded 13px
          label, per explicit instruction. */}
      <span className="flex h-8 shrink-0 items-center gap-1.5 rounded-[10px] border border-[#E2E8F0] bg-white px-[10px] text-[11px] font-medium text-[#475569] dark:border-[#262B38] dark:bg-[#12151D] dark:text-[#9CA3AF]">
        <CheckSquare size={12} className="text-[var(--ui-accent)]" />
        {count} Selected
      </span>
      <div className="relative">
        <button
          type="button"
          ref={btnRef}
          onClick={() => {
            const rect = btnRef.current?.getBoundingClientRect();
            if (rect) setPos({ top: rect.bottom + 6, left: rect.left });
            setOpen((current) => !current);
          }}
          aria-haspopup="true"
          aria-expanded={open}
          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[10px] bg-[var(--ui-accent)] px-[10px] text-[11px] font-medium text-white transition-[filter,transform] duration-150 ease-[var(--ease-out-strong)] hover:brightness-95 active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ui-accent)]"
        >
          Bulk Actions
          <ChevronDown size={12} className={`transition-transform duration-150 ease-[var(--ease-in-out-strong)] ${open ? 'rotate-180' : ''}`} />
        </button>
        {open && typeof document !== 'undefined' && createPortal(
          <div
            ref={menuRef}
            style={{ position: 'fixed', top: pos.top, left: pos.left }}
            className="z-[9999] w-48 rounded-xl border border-[#e5e5e7] bg-white p-1 shadow-xl dark:border-[#262B38] dark:bg-[#12151D]"
            onClick={(event) => event.stopPropagation()}
          >
            {canEdit && (
              <button
                type="button"
                onClick={() => { setOpen(false); onBulkEdit(); }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] font-normal text-[#475569] transition-colors hover:bg-[#F1F5F9] dark:text-[#9CA3AF] dark:hover:bg-white/5"
              >
                <Pencil size={13} />
                Bulk Edit
              </button>
            )}
            <button
              type="button"
              onClick={() => { setOpen(false); onExportSelected(); }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] font-normal text-[#475569] transition-colors hover:bg-[#F1F5F9] dark:text-[#9CA3AF] dark:hover:bg-white/5"
            >
              <Download size={13} />
              Export Selected
            </button>
            {canDelete && (
              <button
                type="button"
                onClick={() => { setOpen(false); onDeleteSelected(); }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] font-normal text-rose-600 transition-colors hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-500/10"
              >
                <Trash2 size={13} />
                Delete Selected
              </button>
            )}
            <div className="my-1 border-t border-[#F1F5F9] dark:border-[#1A1E29]" />
            <button
              type="button"
              onClick={() => { setOpen(false); onClearSelection(); }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] font-normal text-[#475569] transition-colors hover:bg-[#F1F5F9] dark:text-[#9CA3AF] dark:hover:bg-white/5"
            >
              <X size={13} />
              Clear Selection
            </button>
          </div>,
          document.body
        )}
      </div>
    </div>
  );
}

// EmptyState's action button — Settlement composes this itself now that
// EmptyState takes a generic `action` node instead of a hardcoded
// Clear-Filters/Refresh pair.
const EMPTY_STATE_ACTION_BUTTON =
  'inline-flex h-9 items-center rounded-[8px] border border-[#E5E7EB] px-3 text-[13px] font-medium text-[#475569] transition-colors hover:bg-[#F1F5F9] dark:border-[#262B38] dark:text-[#9CA3AF] dark:hover:bg-white/5';

// The genuinely-no-data empty state's "Add Record" is the one primary
// action on that screen (opens the same New Record modal as the toolbar's
// own Add dropdown) — filled accent, not the ghost/outline style the
// search-cleared/no-results state's "Clear Search" uses.
const EMPTY_STATE_PRIMARY_BUTTON =
  'inline-flex h-9 items-center rounded-[8px] bg-indigo-600 px-4 text-[13px] font-medium text-white transition-colors hover:bg-indigo-700';

const PAGE_SIZE_OPTIONS = [50, 100, 250, 500];

// "vs yesterday" only when the applied range IS today; otherwise "vs
// previous N days" (custom/week) or "vs same days last month" (month).
function deltaVsLabel(range: DateRangeValue, today: string): string {
  const preset = presetOf(range, today);
  if (preset === 'today') return 'vs yesterday';
  if (preset === 'month') return 'vs same days last month';
  return `vs previous ${daysInRange(range.from, range.to).length} days`;
}

// Wraps the matched portion of `text` in <mark> — case-insensitive, every
// occurrence (not just the first). Row height never changes since <mark>
// is inline; sorting/filtering both key off the raw underlying values,
// never this rendered node, so highlighting can't affect either. Empty
// query (or no match at all) returns the plain string unchanged.
function highlightMatch(text: string, query: string): React.ReactNode {
  const q = query.trim();
  if (!q) return text;
  const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const parts = text.split(new RegExp(`(${escaped})`, 'gi'));
  if (parts.length === 1) return text;
  return parts.map((part, i) =>
    i % 2 === 1 ? (
      <mark key={i} className="rounded-[2px] bg-[#BFDBFE] text-inherit dark:bg-[rgba(37,99,235,0.4)]">{part}</mark>
    ) : (
      part
    )
  );
}

type StlmRow = {
  agentName: string; // bare agent_code — Edit/Create only
  displayName: string; // Opening's name, what every view shows
  amount: string;
  fee: string | null; // optional Settlement Fee; null = none (old rows)
  remarks: string;
  date: string;
  wallet: string;
  brand: string;
  leader: string;
  // Sequential index assigned once at fetch time — the row-selection
  // checkbox system's only stable identity, since nothing in the sheet
  // itself provides one. Survives sort/search/pagination (those only
  // reorder/filter/slice the same row objects, never rebuild them), so a
  // Set<number> of these stays correct across all three; only a real
  // refetch (new row objects) invalidates it, which is exactly when
  // selection should clear anyway.
  _id: number;
};

// Phase 7 — brand resolution (cross-referencing "SSP AG BalanceLimit" +
// per-row suffix override) moved server-side: transactionPageService.ts now
// returns each row's brand pre-resolved via agents.brand_id, the same
// canonical join Today's Opening/Agent Balance already use. The client-side
// computeBrand/resolveBrand/extractBrandSuffix/extractBrandAltFormat/
// stripBrandSuffix logic that used to run here on every fetch is gone —
// nothing in this file needs it anymore.

const MONTH_ABBR = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// Display-only reformat of the raw "M/D/YYYY" sheet value into "Jul 21,
// 2026" — the raw string itself is still what isToday()/sorting/search key
// off of, this never touches the underlying data.
function formatDateDisplay(dateStr: string): string {
  const parts = (dateStr ?? '').trim().split('/');
  if (parts.length !== 3) return dateStr;
  const [m, d, y] = parts.map(Number);
  if (!m || !d || !y) return dateStr;
  return `${MONTH_ABBR[m - 1]} ${d}, ${y}`;
}

// Permanent column identifiers — the single canonical reference for every
// place that needs to name a specific column (switch/case labels,
// comparisons, DEFAULT_COLUMNS itself) instead of scattering the same raw
// string literal through the file. Settlement-specific today (each page's
// own column set differs) — if/when this rolls out elsewhere, each page
// gets its own COLUMN_IDS rather than sharing one.
const COLUMN_IDS = {
  BRAND: 'brand',
  LEADER: 'leader',
  AGENT_NAME: 'agentName',
  WALLET: 'wallet',
  AMOUNT: 'amount',
  FEE: 'fee',
  REMARKS: 'remarks',
  DATE: 'date',
  ACTIONS: 'actions',
} as const;

type ColumnKey = typeof COLUMN_IDS[keyof typeof COLUMN_IDS];
type SortColumn = '' | Exclude<ColumnKey, typeof COLUMN_IDS.ACTIONS>;

// Column definition — Enterprise Table V2's Column Visibility metadata
// (Sprint 1) plus Adaptive Column Width Distribution's sizing model
// (Sprint 3): minWidth/preferredWidth (px) + grow (relative share of any
// space left over once every column has its preferred width). Deliberately
// nothing beyond these three sizing fields — no pinning/render callbacks;
// verified in docs/DESIGN_SYSTEM.md §10 that adding those later doesn't
// require restructuring this shape.
type ColumnDef = {
  id: ColumnKey;
  label: string;
  visible: boolean;
  sortable: boolean;
  hideable: boolean;
  align: 'left' | 'right' | 'center';
  minWidth: number;
  preferredWidth: number;
  grow: number;
};

// Sprint 3.3 visual balancing pass. Sprint 3.2 fixed Date/Remarks
// over-growth by concentrating nearly all grow weight onto Agent Name
// (3.2 vs everyone else ≤1.0) — but that just moved the "one column eats
// all the surplus" problem onto Agent Name instead (it alone absorbed
// ~55% of available extra space on a wide desktop viewport). The fix here
// is spreading growth across all four flexible columns so the row reads as
// a smooth ascending rhythm (Actions/Brand/Date fixed and small → Amount/
// Wallet modest → Agent Name/Remarks the two genuine peaks, nearly equal)
// rather than one column dwarfing the rest 3:1.
//
// Considered `maxWidth` (explicitly allowed this sprint) instead of
// retuning grow, but rejected it: a cap set to what Agent Name/Remarks'
// real content actually needs (a few hundred px) is well below this page's
// realistic desktop/laptop container widths, so once every flexible
// column hit its cap the leftover surplus wouldn't have anywhere left to
// go — it would sit as dead space *after* the last column (Actions),
// since flex packs items from the start. That's the same symptom in a
// different place, not a fix. Spreading grow instead means the surplus
// always has somewhere proportionate to go, at every width tested.
//   anchored Date 0, Brand 0, Actions 0 — fixed-shape content
//            (formatted date, badge code, icon button); unchanged from 3.2
//   modest   Wallet 1.0, Amount 0.7 — some adaptive room, not a lot
//   peak     Agent Name 1.6, Remarks 1.0 — genuinely benefit from room;
//            Agent Name stays somewhat ahead (more variable real content:
//            "N-M2ag-J3-Agate005-Bk" vs Remarks' typically short enum
//            labels), but no longer 3x+ everyone else combined
//
// Sprint 3.4 content-alignment audit — align picked per content type, not
// per current implementation, sizing untouched:
//   Brand centered (was left): a small pill in a FIXED 90px column (grow:
//   0) — centering keeps it at a stable, predictable position regardless
//   of viewport, and the badge is small enough that centering doesn't
//   crowd it against the column's padding.
//   Wallet left (was centered): its column is adaptive (grow: 1.0, ranges
//   ~90-230px across tested viewports) — centering a badge in a column
//   whose width keeps changing makes the badge visually drift left/right
//   as the layout resizes. Left-aligning gives it the same stable anchor
//   Agent Name/Remarks already have, so any extra room the column grows
//   into reads as trailing space after the badge, not a shifting badge.
//   Agent Name/Amount/Remarks/Date/Actions unchanged — already matched
//   their content type (free text left, numbers/dates right, icon
//   button centered).
//
// Post-3.4 visual balancing pass — judged by screenshots at 768-1920px,
// not by recalculating ratios (numeric grow-tuning across 3.1-3.3 kept
// concentrating the "who eats the surplus" problem into a single column
// instead of removing it). Findings that drove this pass:
//   - Left-aligned text/badge columns (Agent Name, Wallet, Remarks) show
//     any surplus width as literal trailing blank space, since the content
//     doesn't stretch to fill it — so a column's *rendered* width, not
//     just its grow number, determines whether it reads as an "empty
//     island." Wallet/Remarks' old preferred widths (130/280) already
//     overshot their real content (a short pill; short enum labels like
//     "STLM TO MC") even before any grow was applied.
//   - Reduced Wallet/Amount/Remarks' preferredWidth close to their real
//     content size and cut their grow substantially, so they read as
//     compact metadata columns (the way Notion/Linear/GitHub Projects size
//     a tag or property column) rather than stretched ones.
//   - Let Agent Name lead as the one clearly primary column (same
//     convention as a "Title"/"Name" column in those tools) — but capped
//     its own grow back down from an initial 2.8 to 2.0 after an 1920px
//     screenshot showed IT developing the same trailing-gap symptom once
//     it was over-grown; redistributed that difference across
//     Wallet/Amount/Remarks (0.3→0.5 each) so an ultra-wide viewport's
//     extra surplus spreads across several columns instead of piling into
//     any single one.
//   - Verified at 768/1024/1280/1440/1920px: 768 correctly hits minWidth
//     and scrolls; 1024-1440 read as evenly balanced with no dominant gap;
//     1920 is looser overall (expected — genuinely more space than the
//     row's content needs) but no longer concentrated into one column.
// SPRINT 4 — TEMPORARY fixed-width visual mockup values. grow/minWidth
// below are now inert (see toFlexColumnStyle) and left untouched so the
// adaptive engine's own tuned values survive for when it's reinstated;
// only preferredWidth is being treated as the literal fixed px width for
// this pass, chosen by iterative screenshot review, not by any formula.
// Balanced-layout pass: text columns left, numeric/date columns right,
// Actions (an icon button, neither text nor number) stays centered. Agent
// Name and Remarks are the two "important" columns (Name/Description
// equivalents) that get real breathing room — and, critically, SHARE the
// leftover row width between them (grow:1 each, see toFlexColumnStyle)
// instead of dumping all of it into Agent Name alone. A single column
// absorbing 100% of the leftover space read as lopsided at normal desktop
// widths (a huge column with visible dead space after short values, while
// everything else looked squeezed together on the right) — splitting the
// growth in two keeps both columns comfortably sized without either one
// dominating. Every other column is sized to its own real content — a
// compact badge (Brand/Wallet), a formatted number/date (Amount/Date), or
// an icon button (Actions) — and stays exactly that width, no wider. No
// invisible spacer columns (removed the Brand<->Agent Name and
// Amount<->Remarks gaps from an earlier pass) — they made the row harder
// to visually balance than just letting real columns absorb the space.
// preferredWidth values below mirror Send Money Settlement's own final
// column-width arrangement (app/sendmoney/settlement/page.tsx's
// columnWidths, tuned there through several rounds of explicit px shifts),
// converted from percentages back to px at this same table's own measured
// 1319px width — both pages render at the same width, so the ratio carries
// over directly. Their sum (~1318px) lands almost exactly at the container
// width, so Cashout's existing flexGrow:1 (non-Remarks) redistributes
// essentially nothing extra — these px values ARE the rendered widths.
const DEFAULT_COLUMNS: ColumnDef[] = [
  // Brand -30px / Actions +30px — real preferredWidth numbers (this split
  // alone can't fix the checkbox-column overflow — see the calc() reserved
  // directly on Brand's flexBasis in flexStyleById below for that part).
  { id: COLUMN_IDS.BRAND, label: 'Brand', visible: true, sortable: true, hideable: true, align: 'left', minWidth: 90, preferredWidth: 149, grow: 0 },
  { id: COLUMN_IDS.LEADER, label: 'Leader', visible: true, sortable: true, hideable: true, align: 'left', minWidth: 100, preferredWidth: 150, grow: 1 },
  { id: COLUMN_IDS.AGENT_NAME, label: 'Agent Name', visible: true, sortable: true, hideable: true, align: 'left', minWidth: 140, preferredWidth: 216, grow: 1 },
  { id: COLUMN_IDS.WALLET, label: 'Wallet', visible: true, sortable: true, hideable: true, align: 'center', minWidth: 90, preferredWidth: 208, grow: 0 },
  { id: COLUMN_IDS.AMOUNT, label: 'Amount', visible: true, sortable: true, hideable: true, align: 'right', minWidth: 115, preferredWidth: 200, grow: 0 },
  { id: COLUMN_IDS.FEE, label: 'Fee', visible: true, sortable: true, hideable: true, align: 'right', minWidth: 90, preferredWidth: 130, grow: 0 },
  { id: COLUMN_IDS.REMARKS, label: 'Type', visible: true, sortable: true, hideable: true, align: 'center', minWidth: 160, preferredWidth: 243, grow: 1 },
  { id: COLUMN_IDS.DATE, label: 'Date', visible: true, sortable: true, hideable: true, align: 'right', minWidth: 110, preferredWidth: 149, grow: 0 },
  { id: COLUMN_IDS.ACTIONS, label: 'Action', visible: true, sortable: false, hideable: false, align: 'center', minWidth: 56, preferredWidth: 109, grow: 0 },
];

const COLUMN_VISIBILITY_STORAGE_KEY = 'settlementColumnVisibility';

// Adaptive Column Width Distribution (Sprint 3), decoupled from its
// renderer (Sprint 3.1) — app/lib/columnLayout.ts's calculateColumnLayout()
// is the renderer-agnostic sizing engine; everything below is this page's
// own Flex-specific translation of that output, and is the ONLY place in
// this file that knows Flex exists. flex-basis starts every column at its
// preferredWidth; flex-grow distributes any leftover space (available -
// total preferred) proportionally once every column already has its
// preferred width; the browser's native flex-shrink (proportional to each
// item's own basis) handles the opposite case, but never below min-width,
// which is a hard floor CSS itself enforces. Once every visible column is
// at its floor and still doesn't fit, the row overflows and DataTable.
// ScrollArea's existing `overflow-x-auto` (see app/components/DataTable.tsx)
// picks it up as horizontal scroll — no JS measurement/ResizeObserver
// needed, the browser recalculates this on every resize for free. Header,
// skeleton, and body rows all read the same per-column values, which is
// what keeps them pixel-aligned with each other and with the footer below.
//
// A future Grid renderer would write its own toGridColumnStyle(layout)
// (e.g. returning { gridColumn: ... } or contributing to a template
// string) from the exact same ColumnLayout input; a native <table>
// renderer would write its own toTableColWidth(layout) for a <col>
// element. Neither touches calculateColumnLayout.
//
// Every column shares any leftover row width equally (flexGrow:1) EXCEPT
// Remarks, which stays pinned to its own preferredWidth. Remarks holds
// short, plain (non-badge) text ("STLM TO MC") — growing its column the
// same as everyone else left that text stranded with a large empty gap
// trailing after it (badges like Brand/Wallet read fine with extra
// surrounding space; a bare left-aligned string does not, it just looks
// orphaned in an oversized box). Excluding it from growth keeps its column
// close to what the text actually needs, so any leftover space goes to the
// other six columns instead. flexShrink:0 throughout means no column
// shrinks below its own preferredWidth; if the row still doesn't fit,
// DataTable.ScrollArea's `overflow-x-auto` handles it as horizontal scroll.
// flexBasis is each column's own preferredWidth in px, with a real CSS
// minWidth floor and flexShrink enabled — not the % of total-preferred-width
// trick a previous version used. That % approach kept proportions locked to
// Send Money Settlement's own tuned ratios, but only Brand ever got an actual
// floor (via a one-off calc(%, - 44px) clamp for the checkbox column), so at
// a narrow-enough container (verified live: viewport 1280px, no zoom
// involved) Brand alone stopped shrinking while every other column's %
// basis kept assuming it hadn't — the row's total then exceeded the
// container by a few px and DataTable.ScrollArea's overflow-x-auto showed a
// permanent horizontal scrollbar under completely ordinary conditions, not
// just extreme zoom. Real flexShrink + minWidth on every column lets the
// browser's own flex algorithm redistribute the squeeze across all of them
// at once (shrinking only the columns that haven't hit their floor yet),
// exactly like a native flex layout is supposed to — the row only truly
// overflows once every column is already at its own minWidth floor.
function toFlexColumnStyle(layout: ColumnLayout<ColumnKey>): CSSProperties {
  return {
    flexGrow: layout.id === COLUMN_IDS.REMARKS ? 0 : 1,
    flexShrink: 1,
    flexBasis: `${layout.preferredWidth}px`,
    minWidth: `${layout.minWidth}px`,
  };
}

// Alignment rule: text left, numbers/currency/dates right, actions center.
// Brand reads as a text label (not a colored status badge), so it stays
// left. Derived from DEFAULT_COLUMNS (single source of truth) rather than
// duplicated here — renderCell only ever sees a bare ColumnKey, not the
// full column def, so this lookup stays as its access point to alignment.
const COLUMN_ALIGN: Record<ColumnKey, 'left' | 'right' | 'center'> = Object.fromEntries(
  DEFAULT_COLUMNS.map((col) => [col.id, col.align])
) as Record<ColumnKey, 'left' | 'right' | 'center'>;

// Size/weight/case matched to Top Up's own table header cells
// (app/topup/page.tsx: text-[11.5px] font-bold uppercase tracking-[0.03em])
// per explicit instruction — Top Up and Settlement now share identical
// header typography, not just column layout.
function headerCellClasses(_active: boolean, _isBrand: boolean, align: 'left' | 'right' | 'center', paddingCls: string = 'px-[8px]') {
  return `group flex items-center text-${align} ${paddingCls} text-[11.5px] leading-[20px] font-bold uppercase tracking-[0.03em] text-[#475569] dark:text-[#9CA3AF] whitespace-nowrap ${
    align === 'right' ? 'justify-end' : align === 'center' ? 'justify-center' : 'justify-start'
  }`;
}

// Sort indicator is always visible (never hover-only, per v3 — discovery
// mattered more than a clean header) at a quiet Gray-400, and switches to
// Primary blue once active. Rendered in its own fixed-size wrapper so the
// label's position never shifts between the unsorted/ascending/descending
// states — only the icon glyph changes, the reserved width doesn't.
function SortIcon({ active, direction }: { active: boolean; direction: 'asc' | 'desc' }) {
  return (
    <span className="flex w-[11px] shrink-0 items-center justify-center transition-colors duration-150 ease-out">
      {!active ? (
        <ChevronsUpDown size={11} className="text-[#94A3B8]" />
      ) : direction === 'asc' ? (
        <ChevronUp size={11} className="text-[var(--ui-accent)]" />
      ) : (
        <ChevronDown size={11} className="text-[var(--ui-accent)]" />
      )}
    </span>
  );
}

// Source data comes in as raw uppercase (e.g. "GEKKO005", "NAGAD") — proper-
// cased for display only (e.g. "Gekko005", "Nagad"); Brand stays untouched
// since its own values (M1, B2, ...) are codes, not prose. Splits on
// whitespace/hyphens so compound names like "N-B4AG-A2-FRANCH001-BK" still
// read sensibly ("N-B4ag-A2-Franch001-Bk") instead of one long capitalized
// blob.
// Acronyms that must stay fully uppercase even when the rest of the string
// gets proper-cased (e.g. "STLM To MC", not "Stlm To Mc") — per explicit
// instruction after Settlement's own "STLM TO MC" remarks value got mangled.
const PROPER_CASE_UPPERCASE_EXCEPTIONS = new Set(['SDP', 'STLM', 'MC']);

function toProperCase(str: string): string {
  return str
    .toLowerCase()
    .split(/([\s-]+)/)
    .map((part) => {
      if (/^[\s-]+$/.test(part)) return part;
      if (PROPER_CASE_UPPERCASE_EXCEPTIONS.has(part.toUpperCase())) return part.toUpperCase();
      return part.charAt(0).toUpperCase() + part.slice(1);
    })
    .join('');
}

// Wallet: a subtler pill — #F8FAFC bg, 1px #E5E7EB border, 999px radius,
// 24px tall, 4px/8px padding, 12px/500.
// Per-wallet tint map — each wallet's own real brand color (Nagad orange,
// Rocket purple, Bkash pink, Upay red), same light-bg/border/text pattern
// used across this file's other badges. Unknown values fall back to the
// same neutral slate this badge used exclusively before.
const WALLET_BADGE_TINTS: Record<string, string> = {
  // Was orange, same hue as K1's own Brand badge — changed to yellow, a
  // color not used anywhere in the Brand tint palette, so a Nagad wallet
  // pill never gets confused for a K1 brand pill at a glance.
  NAGAD: 'bg-yellow-50 text-yellow-700 border-yellow-200 dark:bg-yellow-500/10 dark:text-yellow-400 dark:border-yellow-900/50',
  ROCKET: 'bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-500/10 dark:text-purple-400 dark:border-purple-900/50',
  BKASH: 'bg-pink-50 text-pink-700 border-pink-200 dark:bg-pink-500/10 dark:text-pink-400 dark:border-pink-900/50',
  UPAY: 'bg-red-50 text-red-700 border-red-200 dark:bg-red-500/10 dark:text-red-400 dark:border-red-900/50',
};

function walletBadgeClasses(wallet: string): string {
  return WALLET_BADGE_TINTS[wallet.toUpperCase()] ?? 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-500/10 dark:text-slate-400 dark:border-slate-700';
}

// `wallet` carries the raw value for the color lookup — `children` is the
// (possibly search-highlighted, proper-cased) display content.
function WalletBadge({ children, wallet }: { children: React.ReactNode; wallet: string }) {
  return (
    <span className={`inline-flex h-[24px] items-center rounded-[999px] border px-2 py-1 text-[12px] font-medium transition-[filter] duration-150 hover:brightness-95 dark:hover:brightness-110 ${walletBadgeClasses(wallet)}`}>
      {children}
    </span>
  );
}

// Re-triggers a short opacity+translateY fade whenever `value` changes (e.g.
// after Refresh resolves with new numbers) — same pattern as
// SettlementSummary's own FadeValue, duplicated here since this page's KPI
// cards are now bespoke, not built on that shared component.
function FadeValue({ value, className }: { value: string; className: string }) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    setVisible(false);
    const raf = requestAnimationFrame(() => setVisible(true));
    return () => cancelAnimationFrame(raf);
  }, [value]);

  return (
    <p
      className={`${className} transition-[opacity,transform] duration-200 ease-out ${
        visible ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-[5px]'
      }`}
    >
      {value}
    </p>
  );
}

// Row actions menu (⋮) — self-contained local state + a portal dropdown.
// Edit opens RecordFormModal, Delete opens the second-confirmation
// ConfirmDeleteModal — both real PostgreSQL mutations as of Phase 7. View
// Details stays a disabled placeholder (no detail view exists yet, out of
// this phase's scope).
function RowActionsCell({ row, onEdit, onDelete }: { row: StlmRow; onEdit: (row: StlmRow) => void; onDelete: (row: StlmRow) => void }) {
  const canEdit = useCan('page.settlement.edit');
  const canDelete = useCan('page.settlement.delete');
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ top: 0, left: 0 });
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  // Keeps the portal mounted for 150ms after close so the closing
  // opacity/scale transition (driven by `open` below) can play before React
  // unmounts it — same pattern as the Columns menu.
  const [rendered, setRendered] = useState(false);
  useEffect(() => {
    if (open) {
      setRendered(true);
    } else {
      const timeout = setTimeout(() => setRendered(false), 150);
      return () => clearTimeout(timeout);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (
        btnRef.current && !btnRef.current.contains(target) &&
        menuRef.current && !menuRef.current.contains(target)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [open]);

  const copyRow = () => {
    const text = [
      `Brand: ${row.brand}`,
      `Leader: ${toProperCase(row.leader)}`,
      `Agent Name: ${row.displayName.toUpperCase()}`,
      `Wallet: ${toProperCase(row.wallet)}`,
      `Amount: ${displayNum(row.amount)}`,
      `Fee: ${displayNum(row.fee ?? '')}`,
      `Type: ${toProperCase(row.remarks)}`,
      `Date: ${formatDateDisplay(row.date)}`,
    ].join('\n');
    navigator.clipboard?.writeText(text).catch(() => {});
    setOpen(false);
  };

  if (!canEdit && !canDelete) return null;
  return (
    <span className="relative inline-flex" onClick={(event) => event.stopPropagation()}>
      <button
        ref={btnRef}
        type="button"
        aria-label="Row actions"
        onClick={(event) => {
          event.stopPropagation();
          const rect = btnRef.current?.getBoundingClientRect();
          if (rect) setPos({ top: rect.bottom + 4, left: rect.right - 144 });
          setOpen((current) => !current);
        }}
        className="flex h-8 w-8 items-center justify-center rounded-[8px] text-[#94A3B8] transition-[color,background-color,transform] duration-150 ease-[var(--ease-out-strong)] hover:bg-[#F1F5F9] hover:text-[#475569] active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ui-accent)] dark:hover:bg-white/5"
      >
        <MoreVertical size={16} />
      </button>
      {rendered && typeof document !== 'undefined' && createPortal(
        <div
          ref={menuRef}
          style={{ position: 'fixed', top: pos.top, left: pos.left, transformOrigin: 'top right' }}
          className={`z-[9999] w-36 rounded-xl border border-[#e5e5e7] bg-white p-1 shadow-xl transition-[transform,opacity] duration-150 ease-[var(--ease-out-strong)] dark:border-[#262B38] dark:bg-[#12151D] ${
            open ? 'opacity-100 scale-100' : 'opacity-0 scale-95'
          }`}
          onClick={(event) => event.stopPropagation()}
        >
          {canEdit && (
            <button
              type="button"
              onClick={() => { setOpen(false); onEdit(row); }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] font-normal text-[#475569] transition-colors hover:bg-[#F1F5F9] dark:text-[#9CA3AF] dark:hover:bg-white/5"
            >
              <Pencil size={13} />
              Edit
            </button>
          )}
          <button
            type="button"
            onClick={copyRow}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] font-normal text-[#475569] transition-colors hover:bg-[#F1F5F9] dark:text-[#9CA3AF] dark:hover:bg-white/5"
          >
            <Copy size={13} />
            Copy row
          </button>
          <div className="my-1 border-t border-[#F1F5F9] dark:border-[#1A1E29]" />
          <button
            type="button"
            disabled
            title="Coming soon"
            className="flex w-full cursor-not-allowed items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] font-normal text-[#b3b8c2] dark:text-[#5a5f66]"
          >
            <Eye size={13} />
            View Details
          </button>
          {canDelete && (
            <button
              type="button"
              onClick={() => { setOpen(false); onDelete(row); }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] font-normal text-rose-600 transition-colors hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-500/10"
            >
              <Trash2 size={13} />
              Delete
            </button>
          )}
        </div>,
        document.body
      )}
    </span>
  );
}

// Size AND row density matched to Top Up's own table body cells
// (app/topup/page.tsx: text-[12.5px], py-1.5 = 6px) per explicit
// instruction — color kept as this page's own established token (font
// style/size only, not color). leading-[16px] (down from 20px) keeps
// text+padding comfortably inside the shrunk fixed-height rows without
// clipping, same as Top Up.
function renderCell(row: StlmRow, col: ColumnDef, style: CSSProperties, onEdit: (row: StlmRow) => void, onDelete: (row: StlmRow) => void, searchTerm: string) {
  const key = col.id;
  // 'right'-aligned columns (Amount, Date) get extra right padding (28px
  // vs the usual 8px) mirroring the header's own reserved space — the
  // header word's own edge lands at this same inset boundary, so this
  // padding keeps the data's edge matching it, rather than data extending
  // further right to the column's raw edge. Matches Top Up exactly.
  const rightPad = COLUMN_ALIGN[key] === 'right' ? 'pl-[8px] pr-[28px]' : 'px-[8px]';
  const base = `whitespace-nowrap overflow-hidden text-ellipsis ${rightPad} py-[6px] text-${COLUMN_ALIGN[key]} text-[12.5px] leading-[16px] font-normal text-[#111827] dark:text-[#E5E7EB]`;
  switch (key) {
    case COLUMN_IDS.BRAND:
      return <div key={key} role="cell" style={style} title={row.brand} className={base}>{highlightMatch(row.brand, searchTerm)}</div>;
    case COLUMN_IDS.LEADER: {
      const leaderText = row.leader && row.leader !== '-' ? toProperCase(row.leader) : '−';
      return <div key={key} role="cell" style={style} title={leaderText} className={base}>{highlightMatch(leaderText, searchTerm)}</div>;
    }
    case COLUMN_IDS.AGENT_NAME: {
      // Uppercased for display (kept from the earlier "capitalize Agent
      // Name" request — not part of this column-sizing revert).
      const agentNameText = row.displayName.toUpperCase();
      return <div key={key} role="cell" style={style} title={agentNameText} className={base}>{highlightMatch(agentNameText, searchTerm)}</div>;
    }
    case COLUMN_IDS.WALLET:
      return <div key={key} role="cell" style={style} className={base}><WalletBadge wallet={row.wallet}>{highlightMatch(toProperCase(row.wallet), searchTerm)}</WalletBadge></div>;
    case COLUMN_IDS.AMOUNT:
      // Normal weight, not bold — this is a single row's own amount, not a
      // total/sum. Bold is reserved for genuine totals (e.g. the stat bar's
      // Total Amount above), per explicit instruction.
      return <div key={key} role="cell" style={style} className={`${base} tabular-nums`}>{highlightMatch(displayNum(row.amount), searchTerm)}</div>;
    case COLUMN_IDS.FEE:
      // Optional Settlement Fee (migration 0067) — its own figure, never
      // merged into Amount here. Old rows / no fee = "−".
      return <div key={key} role="cell" style={style} className={`${base} tabular-nums`}>{highlightMatch(displayNum(row.fee ?? ''), searchTerm)}</div>;
    case COLUMN_IDS.REMARKS: {
      // rawVal() never returns '' — blanks come through as '-', which reads
      // like a typo next to real remarks. Normalize to the project's own
      // empty-cell convention (U+2212) instead of leaving it ambiguous.
      const remarksText = row.remarks && row.remarks !== '-' ? toProperCase(row.remarks) : '−';
      return <div key={key} role="cell" style={style} title={remarksText} className={base}>{highlightMatch(remarksText, searchTerm)}</div>;
    }
    case COLUMN_IDS.DATE: {
      const dateText = formatDateDisplay(row.date);
      return <div key={key} role="cell" style={style} className={base}>{highlightMatch(dateText, searchTerm)}</div>;
    }
    case COLUMN_IDS.ACTIONS:
      return <div key={key} role="cell" style={style} className={`${base} flex items-center justify-center`}><RowActionsCell row={row} onEdit={onEdit} onDelete={onDelete} /></div>;
    default:
      return null;
  }
}

export default function StlmPage() {
  // UI-only: hides New/Upload/Edit/Delete for read-only roles; the API
  // routes enforce the same permissions server-side.
  const canEdit = useCan('page.settlement.edit');
  const canUpload = useCan('page.settlement.upload');
  const [stlmRows, setStlmRows] = useState<StlmRow[]>([]);
  // The real Balance Shop Agent roster — sourced from Today's Opening's own
  // already-migrated Postgres read (/api/v2/opening, consumed read-only),
  // not from today's Settlement rows. Settlement only ever sees agents who
  // already had a transaction today; Opening has the full ~3,486-agent list,
  // so a brand-new/rarely-active agent still resolves correctly here.
  const [openingAgentNames, setOpeningAgentNames] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ClassifiedError | null>(null);
  const [spinning, setSpinning] = useState(false);
  // Prior-period's own rows (same shape as stlmRows), same Brand/Leader/
  // Wallet/search filters applied client-side below — lets the "vs
  // yesterday" delta compare apples-to-apples instead of a filtered total
  // against an unfiltered one.
  const [previousPeriodRows, setPreviousPeriodRows] = useState<StlmRow[]>([]);
  // null until the first fetch resolves — server always returns its own
  // resolved {from, to, today} (Effective Today-anchored, see
  // getEffectiveBusinessToday), which becomes the source of truth here
  // rather than this page computing "today" itself.
  const [dateRange, setDateRange] = useState<DateRangeValue | null>(null);
  const [today, setToday] = useState<string>('');
  const [availableDates, setAvailableDates] = useState<string[]>([]);
  // fetchData stays a stable (deps: []) callback like every other handler
  // on this page, but still needs the LATEST applied range on every call
  // (Refresh re-fetches the CURRENT range, not always "today") — a ref
  // avoids the stale-closure problem without making fetchData's identity
  // churn on every range change (which would otherwise re-trigger the
  // mount effect below).
  const dateRangeRef = useRef<DateRangeValue | null>(null);
  useEffect(() => { dateRangeRef.current = dateRange; }, [dateRange]);
  const [searchTerm, setSearchTerm] = useState('');
  const [sortColumn, setSortColumn] = useState<SortColumn>('');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('asc');
  // Row Actions -> Edit (UI-only prototype, no persistence — see
  // RecordFormModal). Holds the row being edited; null means the modal is
  // closed.
  const [editingRow, setEditingRow] = useState<StlmRow | null>(null);
  // Phase 7 — Row Actions -> Delete, second-confirmation dialog. Holds the
  // row pending deletion; null means the modal is closed. Same precedent as
  // editingRow above.
  const [deletingRow, setDeletingRow] = useState<StlmRow | null>(null);
  // "+ Add" dropdown -> New Record / Bulk Import.
  const [newRecordOpen, setNewRecordOpen] = useState(false);
  const [bulkImportOpen, setBulkImportOpen] = useState(false);
  // Checkbox row selection (keyed by StlmRow._id, see its own comment) —
  // persists across sort/search/pagination by design; only cleared by
  // Clear Selection or a fresh fetchData (see there). Reusable base for
  // any future bulk action beyond Bulk Edit (Delete Selected, Export
  // Selected, etc.) — nothing about this state is Bulk-Edit-specific.
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  // Rows counted when Delete Selected was clicked; 0 = confirm dialog closed.
  const [bulkDeleteCount, setBulkDeleteCount] = useState(0);
  const [bulkEditOpen, setBulkEditOpen] = useState(false);
  // Mirrors `selectedIds.size > 0` — shows the "{N} Selected" + Bulk Actions
  // indicator alongside (never instead of) New/Upload/Export/Refresh/
  // Columns, which always stay visible per the standard bulk-selection
  // toolbar spec (no layout shift, no hidden primary actions).
  const [selectionBarRendered, setSelectionBarRendered] = useState(false);
  const [page, setPage] = useState(1);
  const [rowsPerPage, setRowsPerPage] = useState(50);

  // Column Visibility (Enterprise Table V2, Sprint 1) — persisted the same
  // way Sidebar persists its own panel state: read once on mount (gated by
  // `mounted` so the write-effect below can't fire during the initial
  // render and clobber a saved value back to the all-visible default),
  // written on every change thereafter.
  const [columnDefs, setColumnDefs] = useState<ColumnDef[]>(DEFAULT_COLUMNS);
  const [columnsMenuOpen, setColumnsMenuOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const columnsButtonRef = useRef<HTMLButtonElement>(null);

  // Toolbar filters — Brand/Leader/Wallet, same style/arrangement as
  // Balance (app/agentbal/page.tsx). Only these 3 facets exist as real
  // columns on this page (no Wallet Type/Wallet Status here).
  const [brandFilter, setBrandFilter] = useState<Record<string, boolean>>({});
  const [leaderFilter, setLeaderFilter] = useState<Record<string, boolean>>({});
  const [walletFilter, setWalletFilter] = useState<Record<string, boolean>>({});
  const [brandMenuOpen, setBrandMenuOpen] = useState(false);
  const [leaderMenuOpen, setLeaderMenuOpen] = useState(false);
  const [walletMenuOpen, setWalletMenuOpen] = useState(false);
  const brandButtonRef = useRef<HTMLButtonElement>(null);
  const leaderButtonRef = useRef<HTMLButtonElement>(null);
  const walletButtonRef = useRef<HTMLButtonElement>(null);
  const refreshButtonRef = useRef<HTMLButtonElement>(null);
  const exportButtonRef = useRef<HTMLButtonElement>(null);
  const uploadButtonRef = useRef<HTMLButtonElement>(null);
  const newButtonRef = useRef<HTMLButtonElement>(null);
  const refreshTooltip = useTooltip(refreshButtonRef);
  const exportTooltip = useTooltip(exportButtonRef);
  const columnsTooltip = useTooltip(columnsButtonRef);
  const uploadTooltip = useTooltip(uploadButtonRef);
  const newTooltip = useTooltip(newButtonRef);

  useEffect(() => {
    setMounted(true);
    const saved = getPreference<Record<string, boolean> | null>(COLUMN_VISIBILITY_STORAGE_KEY, null);
    if (!saved) return;
    setColumnDefs((current) =>
      current.map((col) => (col.id in saved ? { ...col, visible: saved[col.id] } : col))
    );
  }, []);

  useEffect(() => {
    if (!mounted) return;
    const visibility = Object.fromEntries(columnDefs.map((col) => [col.id, col.visible])) as Record<ColumnKey, boolean>;
    setPreference(COLUMN_VISIBILITY_STORAGE_KEY, visibility);
  }, [columnDefs, mounted]);

  // Gated on `mounted` so the very first paint never shows the all-visible
  // DEFAULT_COLUMNS set before the saved preference has been read (Sprint 1's
  // mount-then-read pattern otherwise briefly paints 7 columns, then snaps
  // down to however many are actually saved — a real, measured layout shift
  // on every reload where columns are hidden). Pre-mount, this renders zero
  // columns instead — matches server-rendered markup exactly (no hydration
  // mismatch) and settles once, straight to the correct final count.
  const visibleColumns = useMemo(
    () => (mounted ? columnDefs : []).filter((col) => col.visible),
    [columnDefs, mounted]
  );

  // Sizing engine (renderer-agnostic) -> renderer translation (Flex, this
  // page's own choice), each recomputed once per visibility change rather
  // than once per cell as columnFlexStyle used to be — an incidental perf
  // win, not a requirement, from separating "what are this column's sizing
  // fields" (calculateColumnLayout) from "what CSS does that become"
  // (toFlexColumnStyle). Render functions receive the resolved style
  // directly and never see ColumnLayout or know Flex exists.
  const columnLayout = useMemo(() => calculateColumnLayout(visibleColumns), [visibleColumns]);
  // Each column now carries a real CSS minWidth + flexShrink:1 (see
  // toFlexColumnStyle), so the browser's own flex algorithm distributes any
  // squeeze across every column at once instead of one column (Brand) being
  // singled out for a manual calc() floor. The 44px checkbox column is a
  // separate fixed-width, flex-shrink:0 sibling in the row JSX below — it
  // never shrinks, so it doesn't need any special accounting here; the
  // other columns simply shrink to make room for it like any other flex
  // item competing for space.
  const flexStyleById = useMemo(
    () => Object.fromEntries(
      columnLayout.map((layout) => [layout.id, toFlexColumnStyle(layout)])
    ) as Record<ColumnKey, CSSProperties>,
    [columnLayout]
  );

  // Skeleton -> table is a real two-step cross-fade, not an instant swap:
  // once data arrives, the skeleton fades OUT in place (same DOM node, so
  // the opacity transition actually plays) for 120ms, then gets replaced by
  // the real rows, which fade IN over 200ms. Refreshing (loading flips back
  // true) snaps straight back to the skeleton — only the appearance of data
  // needs the soft landing.
  const [rowsPhase, setRowsPhase] = useState<'skeleton' | 'fadingOut' | 'table'>('skeleton');

  useEffect(() => {
    if (loading) {
      setRowsPhase('skeleton');
      return;
    }
    setRowsPhase('fadingOut');
    const timer = setTimeout(() => setRowsPhase('table'), 120);
    return () => clearTimeout(timer);
  }, [loading]);

  // Phase 7 — PostgreSQL is the unconditional runtime source. Brand and
  // Leader arrive already resolved (agents.brand_id/leader_id, the same
  // canonical join Today's Opening/Agent Balance use) — no more SSP
  // AG BalanceLimit cross-reference or per-row suffix-override scanning
  // needed client-side; transactionPageService.ts already did that server-
  // side via a plain join. The server now resolves the whole [from, to]
  // range server-side (getSettlementPageData) — rows/total/count/
  // previousPeriodTotal/previousPeriodCount/today/from/to all come back
  // pre-computed; this page no longer filters by isToday()/isYesterday()
  // itself, it just renders what the server already scoped to the applied
  // range (default: Effective Today when dateRangeRef is still null).
  const fetchData = useCallback(async (rangeOverride?: DateRangeValue) => {
    try {
      setSpinning(true);
      setLoading(true);
      setError(null);

      // onRefresh/onRetry/onImported pass fetchData by reference, so a click
      // event can arrive here — only a real {from,to} counts as an override.
      const range = (typeof rangeOverride?.from === 'string' && typeof rangeOverride?.to === 'string' ? rangeOverride : null) ?? dateRangeRef.current;
      const rangeParams = range ? `&from=${range.from}&to=${range.to}` : '';
      const [res, openingRes, availableRes] = await Promise.all([
        fetch(`/api/v2/settlement?t=${Date.now()}${rangeParams}`),
        fetch(`/api/v2/opening?includeInactive=true&t=${Date.now()}`),
        fetch(`/api/v2/settlement/available-dates?t=${Date.now()}`),
      ]);
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error || `Request failed with status ${res.status}`);
      }
      type RawStlmRow = { id: number; agentName: string; displayName: string; amount: string; fee: string | null; remarks: string; date: string; wallet: string; brand: string; leader: string };
      const data: {
        rows: RawStlmRow[];
        total: number; count: number; previousPeriodTotal: number; previousPeriodCount: number;
        previousPeriodRows: RawStlmRow[];
        today: string; from: string; to: string;
      } = await res.json();
      const toStlmRow = (r: RawStlmRow): StlmRow => ({
        agentName: r.agentName,
        displayName: r.displayName,
        amount: r.amount,
        fee: r.fee ?? null,
        remarks: r.remarks,
        date: r.date,
        wallet: r.wallet,
        brand: r.brand,
        leader: r.leader,
        _id: r.id,
      });
      const stlm: StlmRow[] = data.rows.map(toStlmRow);

      // Roster for Add/Edit's Agent Name combobox and Bulk Import's
      // validation — the full Balance Shop master list, not just agents who
      // already have a transaction today. /api/v2/opening is Today's
      // Opening's own already-migrated Postgres read (consumed here
      // read-only, not modified).
      if (openingRes.ok) {
        const openingRows: { agentCode: string; walletOpening?: { rawAgentName: string }[] }[] = await openingRes.json();
        const names = new Set<string>();
        openingRows.forEach((r) => {
          if (!r.agentCode || r.agentCode === '-' || r.agentCode === 'OLD') return;
          // Opening's own names (wallet lines, else the bare code) — the only names an entry or upload may use.
          for (const name of openingShopNames(r.agentCode, (r.walletOpening ?? []).map((l) => l.rawAgentName))) names.add(name.toUpperCase());
        });
        setOpeningAgentNames(Array.from(names).sort((a, b) => a.localeCompare(b)));
      }
      if (availableRes.ok) {
        const { dates } = await availableRes.json();
        setAvailableDates(dates);
      }

      const validStlm = stlm.filter(row => row.agentName && row.agentName !== '-' && row.agentName !== '0');

      setStlmRows(validStlm);
      setPreviousPeriodRows(data.previousPeriodRows.map(toStlmRow));
      // A fresh fetch means brand-new row objects — any previous selection
      // may point at ids no longer present (e.g. after a Delete), so it
      // clears here rather than silently pointing at the wrong rows.
      setSelectedIds(new Set());
      setToday(data.today);
      setDateRange({ from: data.from, to: data.to });
    } catch (err) {
      setError(classifyFetchError(err instanceof Error ? err.message : String(err)));
    } finally {
      setLoading(false);
      setSpinning(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  // Phase 10 — real brands table, replacing the old hardcoded
  // SETTLEMENT_BRAND_OPTIONS+'SH' array for the Bulk Import modal's own
  // Brand validation. Fetched once on mount so it's ready before the modal
  // opens; the Edit/New single-record form's own Brand field (unrelated,
  // transactionActionsService.ts-backed) is untouched.
  const [uploadBrandOptions, setUploadBrandOptions] = useState<string[]>([]);
  useEffect(() => {
    fetch('/api/v2/brands?product=cashout')
      .then((res) => (res.ok ? res.json() : []))
      .then((brands: { code: string }[]) => setUploadBrandOptions(brands.map((b) => b.code)))
      .catch(() => {});
  }, []);

  useEffect(() => {
    setPage(1);
  }, [searchTerm, sortColumn, sortDirection, rowsPerPage]);

  const searchedRows = stlmRows.filter((row) => {
    const haystack = `${row.displayName} ${row.amount} ${row.remarks} ${row.date} ${row.wallet} ${row.brand} ${row.leader}`.toLowerCase();
    return haystack.includes(searchTerm.toLowerCase());
  });

  // Toolbar filters — Brand/Leader/Wallet, same shape/behavior as Balance
  // (app/agentbal/page.tsx): options are the full universe of values seen in
  // stlmRows (unaffected by search/other filters), faceted counts below
  // narrow per-dropdown, and filteredRows is the one that actually gates
  // the table.
  const brandOptions = useMemo(
    () => Array.from(new Set(stlmRows.map((row) => row.brand).filter(Boolean))).sort((a, b) => a.localeCompare(b)),
    [stlmRows]
  );
  const leaderOptions = useMemo(
    () => Array.from(new Set(stlmRows.map((row) => row.leader).filter(Boolean))).sort((a, b) => a.localeCompare(b)),
    [stlmRows]
  );
  const walletOptions = useMemo(
    () => Array.from(new Set(stlmRows.map((row) => row.wallet).filter(Boolean))).sort((a, b) => a.localeCompare(b)),
    [stlmRows]
  );

  const isBrandChecked = (name: string) => brandFilter[name] !== false;
  const isLeaderChecked = (name: string) => leaderFilter[name] !== false;
  const isWalletChecked = (name: string) => walletFilter[name] !== false;

  const anyBrandUnchecked = brandOptions.some((name) => !isBrandChecked(name));
  const anyLeaderUnchecked = leaderOptions.some((name) => !isLeaderChecked(name));
  const anyWalletUnchecked = walletOptions.some((name) => !isWalletChecked(name));

  const selectedBrandCount = brandOptions.filter((name) => isBrandChecked(name)).length;
  const selectedLeaderCount = leaderOptions.filter((name) => isLeaderChecked(name)).length;
  const selectedWalletCount = walletOptions.filter((name) => isWalletChecked(name)).length;

  const anyFilterActive = anyBrandUnchecked || anyLeaderUnchecked || anyWalletUnchecked;

  const resetAllFilters = useCallback(() => {
    setBrandFilter({});
    setLeaderFilter({});
    setWalletFilter({});
    setBrandMenuOpen(false);
    setLeaderMenuOpen(false);
    setWalletMenuOpen(false);
  }, []);

  // Same Brand/Leader/Wallet/search predicate as filteredRows below, applied
  // to the PRIOR period's own rows — feeds the "vs yesterday" delta so that
  // comparison stays apples-to-apples with whatever's currently filtered in
  // (per explicit instruction), instead of comparing a filtered total
  // against yesterday's unfiltered one.
  const previousPeriodFilteredRows = useMemo(() => {
    return previousPeriodRows.filter((row) => {
      const haystack = `${row.displayName} ${row.amount} ${row.remarks} ${row.date} ${row.wallet} ${row.brand} ${row.leader}`.toLowerCase();
      if (!haystack.includes(searchTerm.toLowerCase())) return false;
      if (brandFilter[row.brand] === false) return false;
      if (leaderFilter[row.leader] === false) return false;
      if (walletFilter[row.wallet] === false) return false;
      return true;
    });
  }, [previousPeriodRows, searchTerm, brandFilter, leaderFilter, walletFilter]);

  const filteredRows = useMemo(() => {
    let list = searchedRows;
    if (brandOptions.some((name) => brandFilter[name] === false)) {
      list = list.filter((row) => brandFilter[row.brand] !== false);
    }
    if (leaderOptions.some((name) => leaderFilter[name] === false)) {
      list = list.filter((row) => leaderFilter[row.leader] !== false);
    }
    if (walletOptions.some((name) => walletFilter[name] === false)) {
      list = list.filter((row) => walletFilter[row.wallet] !== false);
    }
    return list;
  }, [searchedRows, brandFilter, brandOptions, leaderFilter, leaderOptions, walletFilter, walletOptions]);

  // Faceted option counts — each omits its own facet's clause so unchecking
  // an option in a dropdown doesn't shrink its own list toward zero.
  const brandFilterOptions = useMemo(() => {
    let list = searchedRows;
    if (leaderOptions.some((name) => leaderFilter[name] === false)) {
      list = list.filter((row) => leaderFilter[row.leader] !== false);
    }
    if (walletOptions.some((name) => walletFilter[name] === false)) {
      list = list.filter((row) => walletFilter[row.wallet] !== false);
    }
    const counts = new Map<string, number>();
    for (const row of list) counts.set(row.brand, (counts.get(row.brand) ?? 0) + 1);
    return brandOptions.map((name) => ({ value: name, label: name, count: counts.get(name) ?? 0 }));
  }, [searchedRows, leaderFilter, leaderOptions, walletFilter, walletOptions, brandOptions]);

  const leaderFilterOptions = useMemo(() => {
    let list = searchedRows;
    if (brandOptions.some((name) => brandFilter[name] === false)) {
      list = list.filter((row) => brandFilter[row.brand] !== false);
    }
    if (walletOptions.some((name) => walletFilter[name] === false)) {
      list = list.filter((row) => walletFilter[row.wallet] !== false);
    }
    const counts = new Map<string, number>();
    for (const row of list) counts.set(row.leader, (counts.get(row.leader) ?? 0) + 1);
    return leaderOptions.map((name) => ({ value: name, label: toProperCase(name), count: counts.get(name) ?? 0 }));
  }, [searchedRows, brandFilter, brandOptions, walletFilter, walletOptions, leaderOptions]);

  const walletFilterOptions = useMemo(() => {
    let list = searchedRows;
    if (brandOptions.some((name) => brandFilter[name] === false)) {
      list = list.filter((row) => brandFilter[row.brand] !== false);
    }
    if (leaderOptions.some((name) => leaderFilter[name] === false)) {
      list = list.filter((row) => leaderFilter[row.leader] !== false);
    }
    const counts = new Map<string, number>();
    for (const row of list) counts.set(row.wallet, (counts.get(row.wallet) ?? 0) + 1);
    return walletOptions.map((name) => ({ value: name, label: toProperCase(name), count: counts.get(name) ?? 0 }));
  }, [searchedRows, brandFilter, brandOptions, leaderFilter, leaderOptions, walletOptions]);

  const sortedRows = useMemo(() => {
    if (!sortColumn) return filteredRows;
    const list = [...filteredRows];
    list.sort((a, b) => {
      const getValue = (row: StlmRow) => {
        switch (sortColumn) {
          case COLUMN_IDS.BRAND:
            return row.brand.toLowerCase();
          case COLUMN_IDS.LEADER:
            return row.leader.toLowerCase();
          case COLUMN_IDS.AGENT_NAME:
            return row.displayName.toLowerCase();
          case COLUMN_IDS.WALLET:
            return row.wallet.toLowerCase();
          case COLUMN_IDS.AMOUNT:
            return parseAmount(row.amount);
          case COLUMN_IDS.FEE:
            return parseAmount(row.fee ?? '');
          case COLUMN_IDS.REMARKS:
            return row.remarks.toLowerCase();
          case COLUMN_IDS.DATE:
            return row.date.toLowerCase();
          default:
            return '';
        }
      };

      const valueA = getValue(a);
      const valueB = getValue(b);

      if (typeof valueA === 'string' || typeof valueB === 'string') {
        const comparison = String(valueA).localeCompare(String(valueB));
        return sortDirection === 'asc' ? comparison : -comparison;
      }

      const comparison = (valueA as number) - (valueB as number);
      return sortDirection === 'asc' ? comparison : -comparison;
    });
    return list;
  }, [filteredRows, sortColumn, sortDirection]);

  const totalPages = Math.max(1, Math.ceil(sortedRows.length / rowsPerPage));
  const currentPage = Math.min(page, totalPages);
  const startIndex = (currentPage - 1) * rowsPerPage;
  const endIndex = startIndex + rowsPerPage;
  const pagedRows = sortedRows.slice(startIndex, endIndex);

  // Header checkbox only ever acts on the CURRENT page's rows (per spec),
  // even though selectedIds itself can hold ids from other pages too.
  const pageRowIds = pagedRows.map((row) => row._id);
  const selectedOnPageCount = pageRowIds.filter((id) => selectedIds.has(id)).length;
  const allOnPageSelected = pageRowIds.length > 0 && selectedOnPageCount === pageRowIds.length;


  // Swaps back to the Add button the instant selectedIds hits 0 — no exit
  // delay. An earlier version held the "{N} Selected"/Bulk Edit cluster
  // rendered for 150ms after reaching 0 so its own fade-out could play, but
  // that read as a stale "0 Selected" catching the user's eye right after
  // they'd already cleared the selection — worse than an instant swap.
  useEffect(() => {
    setSelectionBarRendered(selectedIds.size > 0);
  }, [selectedIds.size]);

  const toggleRowSelection = useCallback((id: number) => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }, []);

  const toggleSelectAllOnPage = useCallback(() => {
    if (allOnPageSelected) {
      // Same fast full reset the old "Clear Selection" button used — a
      // plain setSelectedIds(new Set()), instead of copying the existing
      // Set and deleting this page's ids out of it one by one, which is
      // what made unchecking via the header checkbox feel noticeably
      // slower (a visible "0 Selected" lag) than the button was.
      setSelectedIds(new Set());
      return;
    }
    setSelectedIds((current) => {
      const next = new Set(current);
      pageRowIds.forEach((id) => next.add(id));
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allOnPageSelected, pageRowIds.join(',')]);

  // Reverses DateInput's own "Jul 24, 2026" display format back into this
  // page's raw "M/D/YYYY" row storage convention — mirrors the same
  // conversion BulkImportModal's Edit Row dialog already does.
  const parseDisplayDateToStorage = (display: string): string => {
    const parsed = new Date(display);
    if (isNaN(parsed.getTime())) return display;
    return `${parsed.getMonth() + 1}/${parsed.getDate()}/${parsed.getFullYear()}`;
  };

  // Phase 7 — shared by Single Edit and Bulk Edit, same one-endpoint,
  // one-transaction, all-or-nothing pattern as Today's Opening's
  // updateOpeningAgents (ids is [oneId] for Single Edit, or the full
  // selection for Bulk Edit).
  const patchSettlementRows = useCallback(async (ids: number[], updates: Record<string, string>) => {
    const res = await fetch('/api/v2/settlement', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids, updates }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) throw new Error(body?.error || 'Update failed.');
    await fetchData();
  }, [fetchData]);

  const handleEditSave = useCallback(async (values: Record<string, string>) => {
    if (!editingRow) return;
    await patchSettlementRows([editingRow._id], {
      agentName: values.agentName,
      wallet: values.wallet,
      amount: values.amount,
      fee: values.fee ?? '',
      remarks: values.remarks ?? '',
      date: parseDisplayDateToStorage(values.date),
    });
    setEditingRow(null);
  }, [editingRow, patchSettlementRows]);

  const handleCreateSave = useCallback(async (values: Record<string, string>) => {
    const res = await fetch('/api/v2/settlement', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        agentName: values.agentName,
        wallet: values.wallet,
        amount: values.amount,
        fee: values.fee ?? '',
        remarks: values.remarks ?? '',
        date: parseDisplayDateToStorage(values.date),
      }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) throw new Error(body?.error || 'Create failed.');
    await fetchData();
    setNewRecordOpen(false);
  }, [fetchData]);

  const handleConfirmDelete = useCallback(async () => {
    if (!deletingRow) return;
    const res = await fetch('/api/v2/settlement', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: deletingRow._id }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) throw new Error(body?.error || 'Delete failed.');
    await fetchData();
    setDeletingRow(null);
  }, [deletingRow, fetchData]);

  // Delete Selected — one existing single-row DELETE per selected id.
  const handleConfirmBulkDelete = useCallback(async () => {
    try {
      await deleteRowsOneByOne(Array.from(selectedIds), (id) => deleteJson('/api/v2/settlement', { id }));
    } finally {
      setSelectedIds(new Set());
      await fetchData();
    }
  }, [selectedIds, fetchData]);

  const handleBulkEditApply = useCallback(async (updates: BulkEditUpdates) => {
    const payload: Record<string, string> = {};
    if (updates.wallet !== undefined) payload.wallet = updates.wallet;
    if (updates.remarks !== undefined) payload.remarks = updates.remarks;
    if (updates.date !== undefined) payload.date = parseDisplayDateToStorage(updates.date);
    await patchSettlementRows(Array.from(selectedIds), payload);
    setBulkEditOpen(false);
    setSelectedIds(new Set());
  }, [selectedIds, patchSettlementRows]);

  useEffect(() => {
    if (page !== currentPage) {
      setPage(currentPage);
    }
  }, [page, currentPage]);

  const settlementRecordFields: RecordFormField[] = useMemo(() => [
    // 'SH' appended locally (not part of the shared SETTLEMENT_BRAND_OPTIONS
    // constant) — real Cashout Settlement data includes SH-brand agents
    // (e.g. CYPHER series), confirmed live; same fix already applied to
    // /sendmoney/opening's own Brand field for the identical reason. Brand
    // itself is never submitted (see transactionActionsService.ts), so this
    // only prevents a real, valid value from wrongly blocking Save.
    { key: 'brand', label: 'Brand', kind: 'combobox', options: [...SETTLEMENT_BRAND_OPTIONS, 'SH'], required: true },
    { key: 'agentName', label: 'Agent Name', kind: 'combobox', options: openingAgentNames, required: true },
    { key: 'wallet', label: 'Wallet', kind: 'combobox', options: CASHOUT_WALLET_OPTIONS, required: true },
    { key: 'amount', label: 'Amount', kind: 'amount', required: true },
    { key: 'fee', label: 'Fee', kind: 'amount', placeholder: 'Optional' },
    { key: 'remarks', label: 'Type', kind: 'combobox', options: SETTLEMENT_REMARKS_SUGGESTIONS, allowCustom: true },
    { key: 'date', label: 'Date', kind: 'date', required: true },
  ], [openingAgentNames]);

  // Optional `rowsOverride`/`fileTag` let the Bulk Actions dropdown's own
  // "Export Selected" reuse this same export path against just the
  // checked rows, instead of duplicating the worksheet-building logic.
  const handleExport = useCallback((rowsOverride?: StlmRow[], fileTag: string = 'SETTLEMENT') => {
    const getExportValue = (row: StlmRow, key: ColumnKey) => {
      switch (key) {
        case COLUMN_IDS.BRAND:
          return row.brand;
        case COLUMN_IDS.LEADER:
          return row.leader;
        case COLUMN_IDS.AGENT_NAME:
          return row.displayName;
        case COLUMN_IDS.WALLET:
          return row.wallet;
        case COLUMN_IDS.AMOUNT:
          return exportNum(row.amount);
        case COLUMN_IDS.FEE:
          return row.fee == null ? '' : exportNum(row.fee);
        case COLUMN_IDS.REMARKS:
          return row.remarks;
        case COLUMN_IDS.DATE:
          return row.date;
        default:
          return '';
      }
    };

    const exportColumns = visibleColumns.filter((col) => col.id !== COLUMN_IDS.ACTIONS);
    const headers = exportColumns.map((col) => col.label);
    const data = (rowsOverride ?? sortedRows).map((row) => exportColumns.map((col) => getExportValue(row, col.id)));

    const worksheet = XLSX.utils.aoa_to_sheet([headers, ...data]);
    worksheet['!cols'] = headers.map(() => ({ wch: 16 }));

    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Settlement');

    const now = new Date();
    const datePart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const timePart = `${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}`;
    XLSX.writeFile(workbook, `SSP1_${fileTag}_${datePart}_${timePart}.xlsx`);
  }, [sortedRows, visibleColumns]);

  const handleExportSelected = useCallback(() => {
    const selectedRows = sortedRows.filter((row) => selectedIds.has(row._id));
    handleExport(selectedRows, 'SETTLEMENT_SELECTED');
  }, [sortedRows, selectedIds, handleExport]);

  // Clears the free-text search — the "Clear Search" action on the
  // No-Search-Results state.
  const clearSearch = useCallback(() => {
    setSearchTerm('');
  }, []);

  const handlePageSizeChange = useCallback((size: number) => {
    setRowsPerPage(size);
  }, []);

  // Genuinely-no-data (stlmRows itself is empty) vs a search/filter that
  // just happens to return nothing are different states with different
  // copy, icon, and action — computed once here, reused by both the
  // desktop and mobile empty-state renders below. Deliberately keyed off
  // stlmRows (the unfiltered set), not sortedRows, so an active search that
  // returns zero rows out of a real dataset never gets mistaken for "no
  // records exist at all."
  // Compact horizontal stat bar — replaces the earlier 4-card icon KPI row
  // (too much empty space for how little each one held), matching Top Up's
  // own redesign (app/topup/page.tsx) exactly. One hero stat (Total Amount
  // + full-figure subtitle + a trend chip comparing to yesterday) plus
  // Today's Count, inline in one thin row. Yesterday's Total Amount is no
  // longer shown at all — its value only surfaces inside the delta chip.
  // Yesterday's Count was dropped too (explicit instruction).
  // Total Amount/Today's Count reflect the rows CURRENTLY VISIBLE in the
  // table (filteredRows — after search, Brand/Leader/Wallet, and the
  // applied date range), not the server's unfiltered range total — per
  // explicit instruction, these two must always match what's actually on
  // screen, recalculating on every filter/search change automatically since
  // they're derived from filteredRows itself. previousPeriodFilteredRows
  // gets the identical predicate applied to yesterday's (or the prior
  // equal-length period's) own rows for the delta chip below.
  const filteredTotal = useMemo(() => filteredRows.reduce((sum, r) => sum + parseAmount(r.amount), 0), [filteredRows]);
  const filteredPreviousTotal = useMemo(() => previousPeriodFilteredRows.reduce((sum, r) => sum + parseAmount(r.amount), 0), [previousPeriodFilteredRows]);
  const amountChange = filteredTotal - filteredPreviousTotal;
  const amountTrend: 'up' | 'down' | 'flat' = amountChange > 0 ? 'up' : amountChange < 0 ? 'down' : 'flat';
  const isTodayRange = !!dateRange && !!today && presetOf(dateRange, today) === 'today';
  const heroKpi = useMemo(() => ({
    label: 'Total Amount',
    bigValue: fmtAbbrev(filteredTotal),
    subtitle: fmt(filteredTotal),
  }), [filteredTotal]);
  // Settlement Fee — its own total, never part of Total Amount above.
  const filteredFeeTotal = useMemo(() => filteredRows.reduce((sum, r) => sum + parseAmount(r.fee ?? ''), 0), [filteredRows]);
  const todayCountKpi = useMemo(() => ({
    label: isTodayRange ? "Today's Count" : 'Count',
    bigValue: filteredRows.length.toLocaleString('en-US'),
  }), [filteredRows, isTodayRange]);

  const hasAnyRecords = stlmRows.length > 0;
  const emptyStateNode = !hasAnyRecords ? (
    <EmptyState
      icon={Inbox}
      title="No Settlement Records"
      description="Settlement records will appear here once they are created or imported."
      action={
        !canEdit ? undefined : <button type="button" onClick={() => setNewRecordOpen(true)} className={EMPTY_STATE_PRIMARY_BUTTON}>
          Add Record
        </button>
      }
    />
  ) : (
    <EmptyState
      title="No matching settlement records."
      description="Try changing your search or filters."
      action={
        <button type="button" onClick={clearSearch} className={EMPTY_STATE_ACTION_BUTTON}>
          Clear Search
        </button>
      }
    />
  );

  return (
    <div className={`settlement-page h-screen w-full flex flex-col overflow-hidden bg-background text-foreground transition-colors duration-300 dark:bg-[#0A0C11] ${manrope.variable} ${spaceGrotesk.variable}`}>
      {/* Page-scoped font override (Manrope/Space Grotesk, matching Daily
          Txn Entry's own treatment) — cascades down through SettlementHeader
          too even though that component is shared/universal, since it sets
          no font-family of its own. Every other page using SettlementHeader
          stays on Inter, unaffected. */}
      <style>{`
        .settlement-page {
          font-family: var(--font-manrope), ui-sans-serif, system-ui, sans-serif;
        }
        .settlement-page .tabular-nums {
          font-family: var(--font-space-grotesk), ui-monospace, monospace;
        }
      `}</style>
      <SettlementHeader
        icon={ArrowLeftRight}
        title="Settlement"
        isRefreshing={spinning}
        onRefresh={fetchData}
      />
      {/* px-4 md:px-[28px] + the inner mx-auto max-w-[1400px] wrapper (no
          padding of its own) copies Daily Txn Entry's own <main> classes
          and nesting order exactly (app/daily-txn-entry/page.tsx), matching
          Top Up (app/topup/page.tsx) — same container size/placement. */}
      <main className="flex-1 flex flex-col overflow-hidden px-4 pb-6 md:px-[28px] md:pb-8">
        <div className="mx-auto flex w-full max-w-[1400px] flex-1 flex-col min-h-0">

        {error && <ConnectionErrorState error={error} onRetry={fetchData} />}

        {!error && (
          <DataTable>
            {/* Compact horizontal stat bar — now lives INSIDE the same
                bordered card as the toolbar/table (was previously a
                separate full-width band above <main>), matching Top Up's
                own merged-container pattern (app/topup/page.tsx) exactly.
                One hero stat (Total Amount + full-figure subtitle + a trend
                chip comparing to yesterday) plus Today's Count, inline in
                one thin row. Yesterday's Total Amount no longer shown at
                all — its value only surfaces inside the delta chip.
                Yesterday's Count dropped too (explicit instruction). */}
            <div className="flex shrink-0 flex-wrap items-center gap-x-6 gap-y-1.5 border-b border-[#E5E7EB] px-[13px] py-[10px] dark:border-[#262B38]">
              {loading ? (
                <>
                  <div className="flex items-center gap-2">
                    <div className="h-2.5 w-20 dt-skeleton rounded-md" />
                    <div className="h-4 w-16 dt-skeleton rounded-md" />
                    <div className="h-4 w-24 dt-skeleton rounded-md" />
                  </div>
                  <div className="flex items-center gap-2 border-l border-border pl-6">
                    <div className="h-2.5 w-14 dt-skeleton rounded-md" />
                    <div className="h-4 w-12 dt-skeleton rounded-md" />
                  </div>
                  <div className="flex items-center gap-2 border-l border-border pl-6">
                    <div className="h-2.5 w-16 dt-skeleton rounded-md" />
                    <div className="h-4 w-8 dt-skeleton rounded-md" />
                  </div>
                  <div className="flex-1" />
                  <div className="h-6 w-24 dt-skeleton rounded-md" />
                </>
              ) : (
                <>
                  <div className="flex min-w-0 items-baseline gap-2">
                    <span className="shrink-0 text-[10px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">{heroKpi.label}</span>
                    <FadeValue value={heroKpi.bigValue} className="shrink-0 text-[17px] font-semibold tabular-nums text-foreground" />
                    <span className="truncate text-[11px] tabular-nums text-muted-foreground">({heroKpi.subtitle})</span>
                    {amountTrend === 'flat' ? (
                      <span className="inline-flex w-fit shrink-0 items-center gap-1 rounded-md bg-muted px-1.5 py-[3px] text-[10.5px] tabular-nums text-muted-foreground">
                        No change
                      </span>
                    ) : (
                      <span className={`inline-flex w-fit shrink-0 items-center gap-1 rounded-md px-1.5 py-[3px] text-[10.5px] tabular-nums ${
                        amountTrend === 'up'
                          ? 'bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10 dark:text-emerald-400'
                          : 'bg-rose-50 text-rose-600 dark:bg-rose-500/10 dark:text-rose-400'
                      }`}>
                        {amountTrend === 'up' ? '▲' : '▼'} {fmt(Math.abs(amountChange))} {dateRange && today ? deltaVsLabel(dateRange, today) : 'vs yesterday'}
                      </span>
                    )}
                  </div>
                  <div className="flex shrink-0 items-baseline gap-2 border-l border-border pl-6">
                    <span className="text-[10px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">Total Fee</span>
                    <FadeValue value={fmt(filteredFeeTotal)} className="text-[14px] font-semibold tabular-nums text-foreground" />
                  </div>
                  <div className="flex shrink-0 items-baseline gap-2 border-l border-border pl-6">
                    <span className="text-[10px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">{todayCountKpi.label}</span>
                    <FadeValue value={todayCountKpi.bigValue} className="text-[14px] font-semibold tabular-nums text-foreground" />
                  </div>
                  <div className="flex-1" />
                  {dateRange && today && (
                    <DateRangeFilter
                      mode="picker"
                      value={dateRange}
                      availableDates={availableDates}
                      today={today}
                      onApply={(next) => fetchData(next)}
                    />
                  )}
                </>
              )}
            </div>
            {/* Same style/arrangement as Balance (app/agentbal/page.tsx):
                Filters (mr-3) -> Search (flex-1, rounded-full) -> Actions
                (ml-3), replacing the old Toolbar/Toolbar.Left/Toolbar.Right
                layout. */}
            <div className="flex shrink-0 flex-nowrap items-center overflow-x-auto border-b border-[#E5E7EB] px-[13px] py-[10px] dark:border-[#262B38]">
              {loading ? (
                <div className="mr-[10px] flex shrink-0 items-center gap-[10px]">
                  <div className="h-8 w-8 shrink-0 dt-skeleton rounded-[10px] xl:w-[74px]" />
                  <div className="h-8 w-8 shrink-0 dt-skeleton rounded-[10px] xl:w-[80px]" />
                  <div className="h-8 w-8 shrink-0 dt-skeleton rounded-[10px] xl:w-[83px]" />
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
                      label="Wallet"
                      icon={WalletIcon}
                      anyUnchecked={anyWalletUnchecked}
                      selectedCount={selectedWalletCount}
                      menuOpen={walletMenuOpen}
                      buttonRef={walletButtonRef}
                      onClick={() => setWalletMenuOpen((current) => !current)}
                    />
                    <FilterDropdown
                      open={walletMenuOpen}
                      onOpenChange={setWalletMenuOpen}
                      anchorRef={walletButtonRef}
                      options={walletFilterOptions}
                      selected={walletFilter}
                      onChange={setWalletFilter}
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
                      aria-label="Search agent, wallet, or brand"
                      value={searchTerm}
                      onChange={(event) => setSearchTerm(event.target.value)}
                      className="flex-1 bg-transparent text-[11px] font-normal text-[#111827] placeholder:text-[#94A3B8] outline-none border-none dark:text-[#E5E7EB]"
                      placeholder="Search agent, wallet, or brand..."
                    />
                  </>
                )}
              </div>

              {/* Selection indicator + Bulk Actions — an ADDED segment, never
                  a replacement. New/Upload/Export/Refresh/Columns below stay
                  exactly where they are whether or not anything is selected,
                  per the standard bulk-selection toolbar spec (no layout
                  shift, no hidden primary actions). */}
              {!loading && selectionBarRendered && (
                <div className="ml-[10px] flex shrink-0 items-center">
                  <BulkActionsMenu
                    count={selectedIds.size}
                    onBulkEdit={() => setBulkEditOpen(true)}
                    onExportSelected={handleExportSelected}
                    onClearSelection={() => setSelectedIds(new Set())}
                    onDeleteSelected={() => setBulkDeleteCount(selectedIds.size)}
                  />
                </div>
              )}

              {loading ? (
                <div className="ml-[10px] flex shrink-0 items-center gap-[10px]">
                  <div className="h-8 w-8 shrink-0 dt-skeleton rounded-[10px] xl:w-[70px]" />
                  <div className="h-8 w-8 shrink-0 dt-skeleton rounded-[10px] xl:w-[82px]" />
                  <div className="h-8 w-8 shrink-0 dt-skeleton rounded-[10px] xl:w-[74px]" />
                  <div className="h-8 w-8 shrink-0 dt-skeleton rounded-[10px]" />
                  <div className="h-8 w-8 shrink-0 dt-skeleton rounded-[10px]" />
                </div>
              ) : (
                <div className="ml-[10px] flex shrink-0 items-center gap-[10px]">
                  {canEdit && (
                    <div className="relative">
                      <button type="button" ref={newButtonRef} onClick={() => setNewRecordOpen(true)} aria-label="New" {...newTooltip.handlers} className={NEW_BUTTON}>
                        <Plus size={13} />
                        <span className="hidden xl:inline">New</span>
                      </button>
                      {newTooltip.rendered && <Tooltip label="New" open={newTooltip.open} pos={newTooltip.pos} onlyWhenCompact />}
                    </div>
                  )}
                  {canUpload && (
                    <div className="relative">
                      <button type="button" ref={uploadButtonRef} onClick={() => setBulkImportOpen(true)} aria-label="Upload" {...uploadTooltip.handlers} className={ICON_BUTTON}>
                        <Upload size={13} />
                        <span className="hidden xl:inline">Upload</span>
                      </button>
                      {uploadTooltip.rendered && <Tooltip label="Upload" open={uploadTooltip.open} pos={uploadTooltip.pos} onlyWhenCompact />}
                    </div>
                  )}
                  <div className="relative">
                    <button type="button" ref={exportButtonRef} onClick={() => handleExport()} aria-label="Export to Excel" {...exportTooltip.handlers} className={ICON_BUTTON}>
                      <Download size={13} />
                      <span className="hidden xl:inline">Export</span>
                    </button>
                    {exportTooltip.rendered && <Tooltip label="Export" open={exportTooltip.open} pos={exportTooltip.pos} onlyWhenCompact />}
                  </div>
                  <div className="relative">
                    <button type="button" ref={refreshButtonRef} onClick={() => fetchData()} aria-label="Refresh Data" {...refreshTooltip.handlers} className={REFRESH_ICON_BUTTON}>
                      <RefreshCw size={13} className={spinning ? 'animate-spin' : ''} />
                    </button>
                    {refreshTooltip.rendered && <Tooltip label="Refresh Data" open={refreshTooltip.open} pos={refreshTooltip.pos} />}
                  </div>
                  <div className="relative">
                    <button
                      type="button"
                      ref={columnsButtonRef}
                      onClick={() => setColumnsMenuOpen((current) => !current)}
                      aria-haspopup="true"
                      aria-expanded={columnsMenuOpen}
                      aria-controls="settlement-columns-popover"
                      aria-label="Customize Columns"
                      {...columnsTooltip.handlers}
                      className={ICON_ONLY_BUTTON}
                    >
                      <Columns3 size={13} />
                    </button>
                    {columnsTooltip.rendered && <Tooltip label="Customize Columns" open={columnsTooltip.open} pos={columnsTooltip.pos} />}
                    <ColumnsDropdown
                      id="settlement-columns-popover"
                      open={columnsMenuOpen}
                      onOpenChange={setColumnsMenuOpen}
                      anchorRef={columnsButtonRef}
                      columns={columnDefs.map((col) => ({ key: col.id, label: col.label, visible: col.visible, hideable: col.hideable }))}
                      onToggle={(key) => setColumnDefs((current) => current.map((c) => (c.id === key ? { ...c, visible: !c.visible } : c)))}
                      onRestoreDefaults={() => setColumnDefs(DEFAULT_COLUMNS.map((col) => ({ ...col })))}
                    />
                  </div>
                </div>
              )}
            </div>
            {/* 6px breathing room above the table's sticky column header —
                page-local spacer, not a change to Toolbar/DataTable's own
                shared internals (both stay untouched for every other
                consumer). Desktop only, matching the table header this is
                separating from; the mobile card list below has no such
                header to separate from. */}
            <div className="hidden h-1.5 shrink-0 sm:block" />
            <DataTable.ScrollArea className="hidden sm:block" loading={loading}>
              {(isScrolled) => (
                <>
                  <DataTable.StickyHeader isScrolled={isScrolled}>
                  <div role="row" className="flex h-[32px] items-center">
                    <div role="columnheader" className="flex h-full w-[44px] shrink-0 items-center justify-center">
                      {loading ? (
                        <div className="h-[11px] w-[11px] dt-skeleton rounded" />
                      ) : (
                        <input
                          type="checkbox"
                          aria-label="Select all rows on this page"
                          checked={allOnPageSelected}
                          onChange={toggleSelectAllOnPage}
                          className="h-[11px] w-[11px] cursor-pointer"
                        />
                      )}
                    </div>
                    {visibleColumns.map((col) => (
                      <div
                        key={col.id}
                        role="columnheader"
                        style={flexStyleById[col.id]}
                        aria-sort={!col.sortable ? undefined : sortColumn === col.id ? (sortDirection === 'asc' ? 'ascending' : 'descending') : 'none'}
                        className={headerCellClasses(col.id !== COLUMN_IDS.BRAND && sortColumn === col.id, col.id === COLUMN_IDS.BRAND, COLUMN_ALIGN[col.id], COLUMN_ALIGN[col.id] === 'right' ? 'pl-[8px] pr-[28px]' : 'px-[8px]')}>
                        {/* Header shimmers along with the body during
                            loading, per explicit instruction — reverses the
                            earlier "headers are never placeholders" spec. */}
                        {loading ? (
                          <div
                            className={`h-[10px] w-3/5 max-w-[58px] dt-skeleton rounded-md ${
                              COLUMN_ALIGN[col.id] === 'right' ? 'ml-auto' : COLUMN_ALIGN[col.id] === 'center' ? 'mx-auto' : ''
                            }`}
                          />
                        ) : !col.sortable ? (
                          // normal-case override: browsers reset
                          // text-transform to none on <button> by default,
                          // so every OTHER (sortable) header already loses
                          // the inherited `uppercase` from headerCellClasses
                          // and falls back to its label's own literal case
                          // ("Brand", not "BRAND"). This plain <span> has no
                          // such reset, so it would otherwise be the only
                          // header actually rendering uppercase ("ACTION")
                          // — this keeps it visually matching the rest.
                          <span className="normal-case">{col.label}</span>
                        ) : (
                          <button
                            type="button"
                            aria-label={`Sort by ${col.label}${sortColumn === col.id ? (sortDirection === 'asc' ? ', ascending' : ', descending') : ''}`}
                            onClick={() => {
                              if (sortColumn === col.id) {
                                setSortDirection((current) => current === 'asc' ? 'desc' : 'asc');
                              } else {
                                setSortColumn(col.id as SortColumn);
                                setSortDirection('asc');
                              }
                            }}
                            className={`relative flex w-full items-center gap-1.5 text-${COLUMN_ALIGN[col.id]} transition-[color,transform] duration-150 ease-[var(--ease-out-strong)] hover:text-[#111827] active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ui-accent)] dark:hover:text-white ${
                              COLUMN_ALIGN[col.id] === 'right' ? 'justify-end' : COLUMN_ALIGN[col.id] === 'center' ? 'justify-center' : 'justify-start'
                            }`}
                          >
                            {COLUMN_ALIGN[col.id] === 'center' || COLUMN_ALIGN[col.id] === 'right' ? (
                              // Any center- or right-aligned column needs
                              // this same treatment: the label sits in its
                              // own relatively-positioned wrapper sized to
                              // its own text only, so the button's
                              // justify-center/justify-end packs that
                              // wrapper (i.e. the label alone) against the
                              // edge. The icon is pulled out with
                              // position:absolute so it never contributes to
                              // the wrapper's width — for 'right' columns
                              // this puts the word's own last letter at the
                              // column's true right edge (matching the data
                              // below it, via the same reserved pr-[28px]
                              // padding mirrored on the data cell), with the
                              // icon floating into that reserved space
                              // rather than at the edge itself. Keyed on
                              // alignment rather than a specific column id
                              // so this keeps working if alignment is
                              // retuned again.
                              <span className="relative inline-flex items-center">
                                {col.label}
                                <span className="absolute left-full ml-1.5 flex items-center">
                                  <SortIcon active={sortColumn === col.id} direction={sortDirection} />
                                </span>
                              </span>
                            ) : (
                              <>
                                <span>{col.label}</span>
                                <SortIcon active={sortColumn === col.id} direction={sortDirection} />
                              </>
                            )}
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                  </DataTable.StickyHeader>
                <div key={rowsPhase === 'table' ? 'data' : 'skeleton'} role="rowgroup">
                  {rowsPhase !== 'table' ? (
                    // Empty — the loading indicator is DataTable.ScrollArea's
                    // own overlay spinner, not row content here.
                    null
                  ) : pagedRows.length > 0 ? pagedRows.map((row, i) => {
                    const isChecked = selectedIds.has(row._id);
                    return (
                      <div
                        key={i}
                        role="row"
                        aria-selected={isChecked}
                        className={`dt-row-stagger-in flex h-[36px] items-center border-b border-[#ECEFF3] last:border-0 dark:border-[#1A1E29] transition-colors duration-150 ease-out ${
                          isChecked
                            ? 'bg-[color:var(--ui-accent-soft)]'
                            : 'hover:bg-black/[0.02] dark:hover:bg-white/[0.025]'
                        }`}
                        style={{ '--stagger-delay': `${Math.min(i, 12) * 30}ms` } as CSSProperties}
                      >
                        <div
                          role="cell"
                          className="flex h-full w-[44px] shrink-0 items-center justify-center"
                        >
                          <input
                            type="checkbox"
                            aria-label={`Select row for ${row.displayName}`}
                            checked={isChecked}
                            onChange={() => toggleRowSelection(row._id)}
                            className="h-[11px] w-[11px] cursor-pointer"
                          />
                        </div>
                        {visibleColumns.map((col) => renderCell(row, col, flexStyleById[col.id], setEditingRow, setDeletingRow, searchTerm))}
                      </div>
                    );
                  }) : rowsPhase === 'table' && (
                    <div role="row">
                      <div role="cell">
                        {emptyStateNode}
                      </div>
                    </div>
                  )}
                </div>
                </>
              )}
            </DataTable.ScrollArea>

            <div className="flex-1 min-h-0 overflow-y-auto sm:hidden">
              <div className="flex flex-col gap-2 p-3">
                {loading ? (
                  <TableLoadingSpinner minHeight={8 * 78} />
                ) : pagedRows.length > 0 ? (
                  pagedRows.map((row, i) => (
                    <div
                      key={i}
                      className="dt-row-stagger-in rounded-xl border border-border bg-white p-3.5 dark:bg-[#12151D]"
                      style={{ '--stagger-delay': `${Math.min(i, 12) * 30}ms` } as CSSProperties}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-bold text-foreground">{row.displayName.toUpperCase()}</p>
                          <p className="truncate text-[12px] font-normal text-muted-foreground">{row.brand} · {toProperCase(row.wallet)}{row.leader && row.leader !== '−' ? ` · ${toProperCase(row.leader)}` : ''}</p>
                        </div>
                        <span className="shrink-0 text-[12px] font-normal text-muted-foreground">{formatDateDisplay(row.date)}</span>
                      </div>

                      <div className="mt-2.5 flex items-baseline justify-between border-t border-border pt-2.5">
                        <span className="text-[11px] font-normal text-muted-foreground">{row.remarks && row.remarks !== '-' ? toProperCase(row.remarks) : '−'}</span>
                        <span className="text-right">
                          <span className="block text-lg font-bold tabular-nums text-foreground">{displayNum(row.amount)}</span>
                          {row.fee != null && <span className="block text-[11px] font-normal tabular-nums text-muted-foreground">Fee {displayNum(row.fee)}</span>}
                        </span>
                      </div>
                    </div>
                  ))
                ) : (
                  emptyStateNode
                )}
              </div>
            </div>

            {!loading && (
              <CompactTableFooter
                recordCountText={
                  sortedRows.length === 0
                    ? 'Showing 0 of 0 Records'
                    : `Showing ${startIndex + 1}–${Math.min(endIndex, sortedRows.length)} of ${sortedRows.length} Records`
                }
                currentPage={currentPage}
                totalPages={totalPages}
                onPageChange={setPage}
                pageSize={rowsPerPage}
                pageSizeOptions={PAGE_SIZE_OPTIONS}
                onPageSizeChange={handlePageSizeChange}
                totalRecords={sortedRows.length}
                variant="premium"
              />
            )}
          </DataTable>
        )}
        </div>
      </main>

      <RecordFormModal
        isOpen={editingRow !== null}
        onClose={() => setEditingRow(null)}
        onSave={handleEditSave}
        title="Edit Settlement Record"
        subtitle="Brand follows the agent automatically and can't be changed here."
        fields={settlementRecordFields}
        initialValues={editingRow ? {
          brand: editingRow.brand,
          // Uppercase, not toProperCase — Agent Name's canonical form is
          // full caps (matches the live table's own .toUpperCase()
          // display), unlike Wallet below which really is Title Case.
          agentName: editingRow.displayName.toUpperCase(),
          wallet: toProperCase(editingRow.wallet),
          amount: String(parseAmount(editingRow.amount)),
          fee: editingRow.fee == null ? '' : String(parseAmount(editingRow.fee)),
          remarks: editingRow.remarks,
          date: formatDateDisplay(editingRow.date),
        } : {}}
        primaryButtonClassName="bg-indigo-600 hover:bg-indigo-700"
      />

      <RecordFormModal
        isOpen={newRecordOpen}
        onClose={() => setNewRecordOpen(false)}
        onSave={handleCreateSave}
        title="New Settlement Record"
        fields={settlementRecordFields}
        initialValues={{}}
        primaryButtonClassName="bg-indigo-600 hover:bg-indigo-700"
      />

      <BulkImportModal
        isOpen={bulkImportOpen}
        onClose={() => setBulkImportOpen(false)}
        onImported={fetchData}
        importApiBasePath="/api/v2/import/settlement"
        product="cashout"
        moduleLabel="Settlement Records"
        templateModule="settlement"
        accentButtonClassName="bg-indigo-600 hover:bg-indigo-700"
        brandOptions={uploadBrandOptions}
        walletOptions={CASHOUT_WALLET_OPTIONS}
        agentRoster={openingAgentNames}
        remarksSuggestions={SETTLEMENT_REMARKS_SUGGESTIONS}
      />

      <BulkEditModal
        isOpen={bulkEditOpen}
        onClose={() => setBulkEditOpen(false)}
        onApply={handleBulkEditApply}
        selectedCount={selectedIds.size}
        walletOptions={CASHOUT_WALLET_OPTIONS}
        remarksSuggestions={SETTLEMENT_REMARKS_SUGGESTIONS}
        primaryButtonClassName="bg-indigo-600 hover:bg-indigo-700"
      />

      <ConfirmDeleteModal
        isOpen={deletingRow !== null}
        onClose={() => setDeletingRow(null)}
        onConfirm={handleConfirmDelete}
        title="Delete Settlement Record"
        subject={deletingRow ? `${deletingRow.displayName.toUpperCase()}'s ${displayNum(deletingRow.amount)} settlement on ${formatDateDisplay(deletingRow.date)}` : ''}
        primaryButtonClassName="bg-rose-600 hover:bg-rose-700"
      />

      <ConfirmDeleteModal
        isOpen={bulkDeleteCount > 0}
        onClose={() => setBulkDeleteCount(0)}
        onConfirm={handleConfirmBulkDelete}
        title="Delete Selected"
        subject={`${bulkDeleteCount} selected settlement record${bulkDeleteCount === 1 ? '' : 's'}`}
        primaryButtonClassName="bg-rose-600 hover:bg-rose-700"
      />
    </div>
  );
}
