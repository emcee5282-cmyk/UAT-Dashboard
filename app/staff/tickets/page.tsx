'use client';

// The staff ticket queue — a team-monitoring view: KPI cards (each one a
// one-click filter), status chips with counts, Team/Priority/Type/Sort
// dropdowns, an All / My tickets toggle, and a minimal mailbox-style table
// where color only appears as small dots. Selecting a row navigates to
// /staff/tickets/[id] (a sibling route under the same layout, see
// layout.tsx) — this table IS the entry point.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { formatTicketId, parseTicketNumber } from '@/app/lib/ticketId';
import { getCachedQueue, setCachedQueue, consumeReturningFromThread, getListScroll, isFreshListEntry, markListMounted, setListQuery, setListScroll, setOpenedFromList } from './queueCache';
import { useRouter, useSearchParams } from 'next/navigation';
import { ChevronDown, Download, Loader2, Megaphone, Moon, RefreshCw, Search, Sun } from 'lucide-react';
import { useVisibilityPolling } from '@/app/lib/useVisibilityPolling';
import { BACKGROUND_POLL_HEADERS } from '@/app/lib/auth/backgroundPoll';
import { useTheme } from '@/app/components/ThemeProvider';
import AccountMenu from '@/app/components/AccountMenu';
import { useCan } from '@/app/lib/auth/useSession';
import AnnouncementsDialog from './AnnouncementsDialog';
import { EXPORT_BUTTON_CLASS } from '@/app/components/ListToolbar';

const POLL_INTERVAL_MS = 9000;
const MINUTE = 60_000;
// Age thresholds (SLA minutes — time since creation minus time spent in
// Waiting on leader, see slaMinutes): under 15 normal, 15–30 amber, over 30
// red and counted as Overdue.
const AGE_WARN_MIN = 15;
const AGE_OVERDUE_MIN = 30;

type TicketType = 'agent_concern' | 'shop_replacement' | 'adding_new_account' | 'topup_request' | 'settlement_request';
type Status = 'pending' | 'ongoing' | 'waiting_on_leader' | 'settled' | 'rejected' | 'closed_no_response';
type Priority = 'urgent' | 'moderate' | 'normal';

type StaffTicketRow = {
  id: number;
  title: TicketType;
  issueType: string | null;
  agentCodes: string[];
  requestShopCode: string | null;
  status: Status;
  priority: Priority;
  createdAt: string;
  // Waiting on leader time (migration 0053): the current spell's start, and
  // finished spells' total — both excluded from the Overdue clock.
  waitingSince: string | null;
  waitingAccumSeconds: number;
  leaderName: string | null;
  assignedTo: number | null;
  assigneeName: string | null;
  hasUnread: boolean;
  // Who on the team last opened it (the per-team unread pointer).
  seenBy: { name: string; at: string } | null;
  canSettle: boolean;
  lastMessageAt: string | null;
  lastActivity: { type: 'leader' | 'staff'; at: string; senderId: number } | null;
};

const TYPE_LABEL: Record<TicketType, string> = {
  agent_concern: 'Agent concern',
  shop_replacement: 'Shop replacement',
  adding_new_account: 'Adding new account',
  topup_request: 'Top-up request',
  settlement_request: 'Settlement request',
};

const STATUS_META: Record<Status, { label: string; dot: string }> = {
  pending: { label: 'Pending', dot: 'bg-amber-500' },
  ongoing: { label: 'Ongoing', dot: 'bg-blue-500' },
  waiting_on_leader: { label: 'Waiting on leader', dot: 'bg-purple-500' },
  settled: { label: 'Settled', dot: 'bg-emerald-500' },
  rejected: { label: 'Rejected', dot: 'bg-gray-400' },
  closed_no_response: { label: 'Closed – No response', dot: 'bg-gray-400' },
};

const OPEN_STATUSES: Status[] = ['pending', 'ongoing', 'waiting_on_leader'];
const isOpen = (t: StaffTicketRow) => OPEN_STATUSES.includes(t.status);

const PRIORITY_RANK: Record<Priority, number> = { urgent: 0, moderate: 1, normal: 2 };

// Team is derived from ticket type, never stored — mirrors which role
// settles it (see TICKET_SETTLE_PERMISSION in permissions.ts).
type Team = 'OPS' | 'ACC';
const TEAM_LABEL: Record<Team, string> = { OPS: 'Operations Team', ACC: 'Account Team' };
const teamOf = (t: StaffTicketRow): Team => (t.title === 'agent_concern' ? 'OPS' : 'ACC');

// Export = exactly the rows the list shows (status, team, priority, type,
// search, KPI card, All / My tickets), in on-screen order. Times in PH time.
const PH_FULL = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Manila', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true });
const phWhen = (iso: string | null) => (iso ? PH_FULL.format(new Date(iso)).replace(',', ' ·') : '−');
async function exportTickets(rows: StaffTicketRow[], statusLabel: string) {
  const { downloadStaffTableExport } = await import('@/app/lib/staffTableExport');
  await downloadStaffTableExport({
    sheet: 'Tickets',
    filename: `Tickets_${statusLabel}`,
    columns: [
      { header: 'No.', width: 7 },
      { header: 'Ticket', width: 10 },
      { header: 'Created (PH)', width: 22 },
      { header: 'Leader', width: 16, bold: true },
      { header: 'Team', width: 12 },
      { header: 'Concern', width: 20 },
      { header: 'Issue', width: 22 },
      { header: 'Shops', width: 28, left: true },
      { header: 'Priority', width: 10 },
      { header: 'Assignee', width: 16 },
      { header: 'Status', width: 20 },
      { header: 'Last activity (PH)', width: 22 },
    ],
    rows: rows.map((t, i) => [
      i + 1,
      formatTicketId(t.id),
      phWhen(t.createdAt),
      t.leaderName || '−',
      TEAM_LABEL[teamOf(t)],
      TYPE_LABEL[t.title],
      t.issueType || '−',
      [...t.agentCodes, ...(t.requestShopCode ? [t.requestShopCode] : [])].join(', ') || '−',
      t.priority.charAt(0).toUpperCase() + t.priority.slice(1),
      t.assigneeName || 'Unassigned',
      STATUS_META[t.status].label,
      phWhen(t.lastActivity?.at ?? t.lastMessageAt),
    ]),
  });
}

// 'unread' = open tickets with a leader reply the team hasn't opened yet.
type ChipValue = 'all' | 'open' | 'unread' | Status;
const CHIPS: { value: ChipValue; label: string }[] = [
  { value: 'all', label: 'All' }, // every status (open + closed)
  { value: 'open', label: 'Open' },
  { value: 'unread', label: 'Unread' },
  { value: 'pending', label: 'Pending' },
  { value: 'ongoing', label: 'Ongoing' },
  { value: 'waiting_on_leader', label: 'Waiting on leader' },
  { value: 'settled', label: 'Settled' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'closed_no_response', label: 'No response' },
];

const EMPTY_IDS: Set<number> = new Set();

type Kpi = 'unassigned' | 'ongoing' | 'waiting' | 'unread' | 'overdue';
type SortValue = 'default' | 'oldest' | 'newest' | 'activity';

// ---- List state <-> URL query ----
// Every filter lives in the URL (?status=&kpi=&team=&priority=&type=&sort=
// &scope=&q=), defaults left out, so Back / browser Back / reload all bring
// the same list back. Unknown values fall back to the default.
type ListState = {
  chip: ChipValue;
  kpi: Kpi | null;
  team: 'all' | Team;
  priority: 'all' | Priority;
  type: 'all' | TicketType;
  sort: SortValue;
  scope: 'all' | 'mine';
  q: string;
};
const DEFAULT_LIST: ListState = { chip: 'open', kpi: null, team: 'all', priority: 'all', type: 'all', sort: 'default', scope: 'all', q: '' };
const KPI_VALUES: Kpi[] = ['unassigned', 'ongoing', 'waiting', 'unread', 'overdue'];
const SORT_VALUES: SortValue[] = ['default', 'oldest', 'newest', 'activity'];

function pick<T extends string>(v: string | null, allowed: readonly T[]): T | undefined {
  return v != null && (allowed as readonly string[]).includes(v) ? (v as T) : undefined;
}

function readListState(sp: { get(name: string): string | null }): ListState {
  return {
    chip: pick(sp.get('status'), CHIPS.map((c) => c.value)) ?? DEFAULT_LIST.chip,
    kpi: pick(sp.get('kpi'), KPI_VALUES) ?? null,
    team: pick(sp.get('team'), ['OPS', 'ACC'] as const) ?? 'all',
    priority: pick(sp.get('priority'), Object.keys(PRIORITY_RANK) as Priority[]) ?? 'all',
    type: pick(sp.get('type'), Object.keys(TYPE_LABEL) as TicketType[]) ?? 'all',
    sort: pick(sp.get('sort'), SORT_VALUES) ?? DEFAULT_LIST.sort,
    scope: sp.get('scope') === 'mine' ? 'mine' : 'all',
    q: sp.get('q') ?? '',
  };
}

// '' for the default list, else '?…' with only the non-default values.
function listQueryString(s: ListState): string {
  const p = new URLSearchParams();
  if (s.chip !== DEFAULT_LIST.chip) p.set('status', s.chip);
  if (s.kpi) p.set('kpi', s.kpi);
  if (s.team !== 'all') p.set('team', s.team);
  if (s.priority !== 'all') p.set('priority', s.priority);
  if (s.type !== 'all') p.set('type', s.type);
  if (s.sort !== DEFAULT_LIST.sort) p.set('sort', s.sort);
  if (s.scope !== 'all') p.set('scope', s.scope);
  if (s.q.trim()) p.set('q', s.q);
  const qs = p.toString();
  return qs ? `?${qs}` : '';
}

const SEARCH_URL_DEBOUNCE_MS = 300;

function ageMinutes(createdAt: string, now: number): number {
  return Math.max(0, Math.floor((now - new Date(createdAt).getTime()) / MINUTE));
}

// The SLA clock: age minus every minute spent in Waiting on leader (the
// ball is in the leader's court then), so Overdue only counts team time.
function slaMinutes(t: StaffTicketRow, now: number): number {
  const waitingMs = (t.waitingAccumSeconds ?? 0) * 1000 + (t.waitingSince ? Math.max(0, now - new Date(t.waitingSince).getTime()) : 0);
  return Math.max(0, Math.floor((now - new Date(t.createdAt).getTime() - waitingMs) / MINUTE));
}

function formatAge(min: number): string {
  if (min < 1) return '<1m';
  if (min < 60) return `${min}m`;
  if (min < 60 * 24) return `${Math.floor(min / 60)}h`;
  return `${Math.floor(min / (60 * 24))}d`;
}

function formatAgo(iso: string, now: number): string {
  const min = ageMinutes(iso, now);
  return min < 1 ? 'just now' : `${formatAge(min)} ago`;
}

function ageClass(t: StaffTicketRow, min: number): string {
  if (!isOpen(t)) return 'text-muted-foreground';
  if (min > AGE_OVERDUE_MIN) return 'text-rose-600 dark:text-rose-400 font-semibold';
  if (min >= AGE_WARN_MIN) return 'text-amber-600 dark:text-amber-400 font-semibold';
  return 'text-muted-foreground';
}

function initials(name: string | null): string {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function activityText(t: StaffTicketRow, meId: number | null, now: number): string {
  const a = t.lastActivity;
  if (!a) return 'Submitted · no reply yet';
  if (a.type === 'leader') return `Leader replied · ${formatAgo(a.at, now)}`;
  return `${a.senderId === meId ? 'You' : 'Team'} replied · ${formatAgo(a.at, now)}`;
}

// Text whose weight changes (read → unread) without changing its width: an
// invisible copy in the heaviest weight sets the size, the visible copy is
// laid over it. Keeps the table's auto-sized columns from shifting.
function StableWeight({ text, weight, reserve }: { text: string; weight: string; reserve: string }) {
  return (
    <span className="inline-grid">
      <span className={`invisible col-start-1 row-start-1 ${reserve}`} aria-hidden>
        {text}
      </span>
      <span className={`col-start-1 row-start-1 ${weight}`}>{text}</span>
    </span>
  );
}

function matchesSearch(t: StaffTicketRow, q: string, messageMatches: Set<number>): boolean {
  if (!q) return true;
  if (messageMatches.has(t.id)) return true;
  const haystack = [
    t.leaderName ?? '',
    formatTicketId(t.id), // "#0045" (partial typing like "#004" matches too)
    TYPE_LABEL[t.title],
    t.issueType ?? '',
    t.requestShopCode ?? '',
    ...t.agentCodes,
  ]
    .join('\n')
    .toLowerCase();
  // 45 / 0045 / #0045 all find ticket 45.
  return haystack.includes(q) || parseTicketNumber(q) === t.id;
}

// Shared pill shape for the white-outline badges (priority, assignee, status).
const PILL = 'inline-flex items-center gap-1.5 rounded-full border border-border dark:border-[#262B38] bg-card dark:bg-[#12151D] px-2.5 py-1 text-[11px] font-medium text-foreground whitespace-nowrap';

function FilterSelect<T extends string>({ value, onChange, options, ariaLabel }: { value: T; onChange: (v: T) => void; options: { value: T; label: string }[]; ariaLabel: string }) {
  return (
    <label className="relative inline-flex">
      <select
        aria-label={ariaLabel}
        value={value}
        onChange={(e) => onChange(e.target.value as T)}
        // field-sizing:content = as wide as the CHOSEN option (not the longest), so the whole filter row fits one line
        className="cursor-pointer appearance-none [field-sizing:content] rounded-lg border border-border dark:border-[#262B38] bg-card dark:bg-[#12151D] py-1.5 pl-3 pr-7 text-[12px] font-medium text-foreground hover:bg-muted/30 dark:hover:bg-[#1A1E29] focus:border-foreground focus:outline-none"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <ChevronDown size={12} className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
    </label>
  );
}

// Open transition for the list — rendered as the page's own <style> so it
// never depends on globals.css. Ease-out-quint, transform/opacity only,
// off for reduced motion. Only applied when entered from elsewhere (see
// queueCache.ts); coming back from a ticket thread it isn't used at all.
const TIX_IN_CSS = `
@keyframes tix-in { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }
.tix-in { animation: tix-in 320ms cubic-bezier(0.22, 1, 0.36, 1) both; }
.tix-in-late { animation-duration: 380ms; animation-delay: 60ms; }
@media (prefers-reduced-motion: reduce) { .tix-in { animation: none; } }

/* Scroll shadow under the sticky header: a short fading strip hung just
   below the header row, over the rows (a box-shadow on the <th> cells gets
   hidden behind the header's own bottom border in this collapsed table). */
.tix-head th { position: relative; }
.tix-head th::after {
  content: ''; position: absolute; left: 0; right: 0; top: 100%; height: 6px;
  background: linear-gradient(to bottom, rgba(15, 23, 42, 0.10), rgba(15, 23, 42, 0));
  opacity: 0; transition: opacity 150ms ease-out; pointer-events: none;
}
.dark .tix-head th::after { background: linear-gradient(to bottom, rgba(0, 0, 0, 0.55), rgba(0, 0, 0, 0)); }
.tix-head.is-scrolled th::after { opacity: 1; }
`;

export default function StaffTicketsIndexPage() {
  const router = useRouter();
  const { theme, toggleTheme } = useTheme();
  // Seeded from the last loaded queue (queueCache.ts) so coming back to the
  // list never flashes the spinner — the fetch below refreshes it quietly.
  const [tickets, setTickets] = useState<StaffTicketRow[] | null>(() => (getCachedQueue()?.tickets as StaffTicketRow[] | undefined) ?? null);
  const [meId, setMeId] = useState<number | null>(() => getCachedQueue()?.meId ?? null);
  // Open transition only when entered from elsewhere — back from a ticket
  // thread the list just swaps in, no animation.
  const [animateIn] = useState(() => !consumeReturningFromThread());
  // Page content eases up softly, the table a beat later (see TIX_IN_CSS).
  const pageInClass = animateIn ? 'tix-in' : '';
  const tableInClass = animateIn ? 'tix-in tix-in-late' : '';
  // Shade under the sticky header only once the table is scrolled (see
  // .tix-head in TIX_IN_CSS).
  const [headScrolled, setHeadScrolled] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [claimingId, setClaimingId] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());

  // Coming back (in-app Back, Esc, browser Back): filters + search from the
  // URL (see readListState) — also how "Leader's other tickets" pre-fills
  // ?q=. A fresh open (new tab, hard refresh, typed URL) starts at the
  // defaults and the URL effect below drops the old query (queueCache.ts).
  const searchParams = useSearchParams();
  const [initial] = useState(() => (isFreshListEntry() ? DEFAULT_LIST : readListState(searchParams)));
  useEffect(() => {
    markListMounted();
  }, []);
  const [search, setSearch] = useState(initial.q);
  // The search as last written to the URL (typing settles first).
  const [urlSearch, setUrlSearch] = useState(initial.q);
  const [messageMatchState, setMessageMatchState] = useState<{ q: string; ids: Set<number> }>({ q: '', ids: EMPTY_IDS });
  const [chip, setChip] = useState<ChipValue>(initial.chip);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState(false);
  const [activeKpi, setActiveKpi] = useState<Kpi | null>(initial.kpi);
  const [team, setTeam] = useState<'all' | Team>(initial.team);
  const [priority, setPriority] = useState<'all' | Priority>(initial.priority);
  const [type, setType] = useState<'all' | TicketType>(initial.type);
  const [sort, setSort] = useState<SortValue>(initial.sort);
  const [scope, setScope] = useState<'all' | 'mine'>(initial.scope);
  const canAnnounce = useCan('announcements.send');
  const [announceOpen, setAnnounceOpen] = useState(false);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const selectAllRef = useRef<HTMLInputElement>(null);
  const tableScrollRef = useRef<HTMLDivElement>(null);

  // Search reaches the URL ~300ms after typing stops (clearing it, at once).
  useEffect(() => {
    const id = setTimeout(() => setUrlSearch(search), search.trim() ? SEARCH_URL_DEBOUNCE_MS : 0);
    return () => clearTimeout(id);
  }, [search]);

  const listQuery = listQueryString({ chip, kpi: activeKpi, team, priority, type, sort, scope, q: urlSearch });

  // State → URL. history.replaceState (not router.replace): Next keeps
  // useSearchParams in sync with it, without a server round-trip per change,
  // and no history entry per filter click. Polling never touches any of this.
  useEffect(() => {
    setListQuery(listQuery);
    if (window.location.search !== listQuery) window.history.replaceState(null, '', `${window.location.pathname}${listQuery}`);
  }, [listQuery]);

  // URL → state, when the URL changes from outside while the list stays
  // mounted (e.g. the sidebar's Tickets link = the default list). Our own
  // writes above already match the state, so they're no-ops here.
  const spString = searchParams.toString();
  const [seenSp, setSeenSp] = useState(spString);
  if (spString !== seenSp) {
    setSeenSp(spString);
    const next = readListState(searchParams);
    if (listQueryString(next) !== listQuery) {
      setChip(next.chip);
      setActiveKpi(next.kpi);
      setTeam(next.team);
      setPriority(next.priority);
      setType(next.type);
      setSort(next.sort);
      setScope(next.scope);
      setSearch(next.q);
      setUrlSearch(next.q);
    }
  }

  // Back from a ticket: same list, same scroll position (only if the
  // filters match the ones that position belongs to). The list renders from
  // the cached queue at once, so the rows are there to scroll to.
  useLayoutEffect(() => {
    setOpenedFromList(null);
    const el = tableScrollRef.current;
    if (el && !animateIn) el.scrollTop = getListScroll(listQuery);
    // mount only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const load = useCallback(() => {
    return fetch('/api/tickets', { headers: BACKGROUND_POLL_HEADERS })
      .then((res) => {
        if (!res.ok) throw new Error('Failed to load tickets');
        return res.json();
      })
      .then((data) => {
        setError(null);
        const nextMeId = typeof data.meId === 'number' ? data.meId : null;
        setMeId(nextMeId);
        setCachedQueue(data.tickets ?? [], nextMeId);
        setTickets((prev) => {
          const next = (data.tickets ?? []) as StaffTicketRow[];
          if (prev && JSON.stringify(prev) === JSON.stringify(next)) return prev;
          return next;
        });
      })
      .catch(() => setError('Could not load the ticket queue. Try refreshing the page.'));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useVisibilityPolling(load, POLL_INTERVAL_MS);

  // Re-render ages / "4m ago" labels every 30s (display only, no fetch).
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  // Chat-text search (e.g. a TXN ID pasted into the thread) — server-side,
  // debounced; returns matching ticket ids only.
  // Matches are stored with the query they answer, so a stale result never
  // applies to a different (or cleared) search box.
  const q = search.trim().toLowerCase();
  const messageMatches = useMemo(() => (messageMatchState.q === q ? messageMatchState.ids : EMPTY_IDS), [messageMatchState, q]);
  useEffect(() => {
    if (q.length < 2) return;
    const ctrl = new AbortController();
    const id = setTimeout(() => {
      fetch(`/api/tickets/search?q=${encodeURIComponent(q)}`, { signal: ctrl.signal })
        .then((res) => (res.ok ? res.json() : { ids: [] }))
        .then((data) => setMessageMatchState({ q, ids: new Set<number>(data.ids ?? []) }))
        .catch(() => {});
    }, 300);
    return () => {
      clearTimeout(id);
      ctrl.abort();
    };
  }, [q]);

  const all = useMemo(() => tickets ?? [], [tickets]);

  // KPI cards are team-wide (not affected by filters), so a card's number is
  // exactly what the table shows after clicking it (clicking resets filters).
  const kpis = useMemo(() => {
    const open = all.filter(isOpen);
    const unassigned = open.filter((t) => !t.assignedTo);
    const oldest = unassigned.reduce<StaffTicketRow | null>((o, t) => (!o || new Date(t.createdAt) < new Date(o.createdAt) ? t : o), null);
    const ongoing = all.filter((t) => t.status === 'ongoing');
    const byAssignee = new Map<string, number>();
    for (const t of ongoing) {
      const key = t.assigneeName ?? 'Unassigned';
      byAssignee.set(key, (byAssignee.get(key) ?? 0) + 1);
    }
    return {
      unassigned: unassigned.length,
      oldestText: oldest ? `Oldest: ${formatAge(ageMinutes(oldest.createdAt, now))} (${formatTicketId(oldest.id)})` : 'Nothing waiting',
      ongoing: ongoing.length,
      ongoingText:
        byAssignee.size > 0
          ? [...byAssignee.entries()]
              .sort((a, b) => (a[0] === 'Unassigned' ? 1 : b[0] === 'Unassigned' ? -1 : a[0].localeCompare(b[0])))
              .map(([name, n]) => `${name.split(/\s+/)[0]} ${n}`)
              .join(' · ')
          : 'No one working a ticket',
      waiting: all.filter((t) => t.status === 'waiting_on_leader').length,
      unread: open.filter((t) => t.hasUnread).length,
      overdue: open.filter((t) => slaMinutes(t, now) > AGE_OVERDUE_MIN).length,
    };
  }, [all, now]);

  const myOpenCount = useMemo(() => all.filter((t) => isOpen(t) && meId != null && t.assignedTo === meId).length, [all, meId]);

  // Everything except the status chip / KPI — chip counts are taken here.
  const base = useMemo(
    () =>
      all.filter(
        (t) =>
          (scope === 'all' || (meId != null && t.assignedTo === meId)) &&
          (team === 'all' || teamOf(t) === team) &&
          (priority === 'all' || t.priority === priority) &&
          (type === 'all' || t.title === type) &&
          matchesSearch(t, q, messageMatches)
      ),
    [all, scope, meId, team, priority, type, q, messageMatches]
  );

  const chipCounts = useMemo(() => {
    const c: Record<ChipValue, number> = { all: base.length, open: 0, unread: 0, pending: 0, ongoing: 0, waiting_on_leader: 0, settled: 0, rejected: 0, closed_no_response: 0 };
    for (const t of base) {
      c[t.status]++;
      if (isOpen(t)) c.open++;
      if (isOpen(t) && t.hasUnread) c.unread++;
    }
    return c;
  }, [base]);

  // All includes closed tickets too, so it defaults to newest first like the closed statuses.
  const closedView = chip === 'all' || chip === 'settled' || chip === 'rejected' || chip === 'closed_no_response';

  const rows = useMemo(() => {
    let r = chip === 'all' ? base : base.filter((t) => (chip === 'open' ? isOpen(t) : chip === 'unread' ? isOpen(t) && t.hasUnread : t.status === chip));
    if (activeKpi === 'unassigned') r = r.filter((t) => !t.assignedTo);
    if (activeKpi === 'unread') r = r.filter((t) => t.hasUnread);
    if (activeKpi === 'overdue') r = r.filter((t) => slaMinutes(t, now) > AGE_OVERDUE_MIN);
    const created = (t: StaffTicketRow) => new Date(t.createdAt).getTime();
    const sorters: Record<SortValue, (a: StaffTicketRow, b: StaffTicketRow) => number> = {
      // Open views: Urgent → Moderate → Normal, oldest first within each.
      // Settled / Rejected views: newest first.
      default: closedView
        ? (a, b) => created(b) - created(a)
        : (a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || created(a) - created(b),
      oldest: (a, b) => created(a) - created(b),
      newest: (a, b) => created(b) - created(a),
      activity: (a, b) => new Date(b.lastMessageAt ?? b.createdAt).getTime() - new Date(a.lastMessageAt ?? a.createdAt).getTime(),
    };
    return [...r].sort(sorters[sort]);
  }, [base, chip, activeKpi, sort, closedView, now]);

  // Selection is UI-only for now (no bulk actions yet); drop ids that are no
  // longer visible so "select all" stays truthful.
  const visibleIds = useMemo(() => new Set(rows.map((t) => t.id)), [rows]);
  const selectedVisible = [...selected].filter((id) => visibleIds.has(id)).length;
  const allSelected = rows.length > 0 && selectedVisible === rows.length;
  useEffect(() => {
    if (selectAllRef.current) selectAllRef.current.indeterminate = selectedVisible > 0 && !allSelected;
  }, [selectedVisible, allSelected]);

  function clearKpi() {
    setActiveKpi(null);
  }

  function applyKpi(k: Kpi) {
    if (activeKpi === k) {
      setActiveKpi(null);
      setChip('open');
      return;
    }
    setScope('all');
    setTeam('all');
    setPriority('all');
    setType('all');
    setSearch('');
    setActiveKpi(k);
    setChip(k === 'ongoing' ? 'ongoing' : k === 'waiting' ? 'waiting_on_leader' : 'open');
  }

  async function claim(t: StaffTicketRow) {
    if (claimingId) return;
    setClaimingId(t.id);
    setActionError(null);
    try {
      const res = await fetch(`/api/tickets/${t.id}/claim`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not claim this ticket.');
      setTickets((prev) =>
        prev ? prev.map((x) => (x.id === t.id ? { ...x, status: data.ticket.status, assignedTo: data.ticket.assignedTo, assigneeName: data.ticket.assigneeName } : x)) : prev
      );
    } catch (err) {
      setActionError(`${formatTicketId(t.id)}: ${err instanceof Error ? err.message : 'Could not claim this ticket.'}`);
      load();
    } finally {
      setClaimingId(null);
    }
  }

  const kpiCards: { key: Kpi; title: string; value: number; sub: string; tone: 'plain' | 'blue' | 'red' }[] = [
    { key: 'unassigned', title: 'Unassigned', value: kpis.unassigned, sub: kpis.oldestText, tone: 'plain' },
    { key: 'ongoing', title: 'Ongoing', value: kpis.ongoing, sub: kpis.ongoingText, tone: 'plain' },
    { key: 'waiting', title: 'Waiting on leader', value: kpis.waiting, sub: 'Auto-returns when leader replies', tone: 'plain' },
    { key: 'unread', title: 'Unread replies', value: kpis.unread, sub: "Leader replied, team hasn't opened", tone: 'blue' },
    { key: 'overdue', title: `Overdue (>${AGE_OVERDUE_MIN}m)`, value: kpis.overdue, sub: 'Past SLA, still open', tone: 'red' },
  ];
  const TONE: Record<'plain' | 'blue' | 'red', { card: string; title: string; value: string; sub: string; active: string }> = {
    plain: { card: 'bg-card dark:bg-[#12151D] border-border dark:border-[#262B38]', title: 'text-muted-foreground', value: 'text-foreground', sub: 'text-muted-foreground', active: 'ring-2 ring-foreground/15' },
    blue: {
      card: 'bg-blue-50 border-blue-200 dark:bg-blue-500/10 dark:border-blue-500/30',
      title: 'text-blue-700 dark:text-blue-300',
      value: 'text-blue-700 dark:text-blue-300',
      sub: 'text-blue-700/80 dark:text-blue-300/80',
      active: 'ring-2 ring-blue-400/40',
    },
    red: {
      card: 'bg-rose-50 border-rose-200 dark:bg-rose-500/10 dark:border-rose-500/30',
      title: 'text-rose-700 dark:text-rose-300',
      value: 'text-rose-700 dark:text-rose-300',
      sub: 'text-rose-700/80 dark:text-rose-300/80',
      active: 'ring-2 ring-rose-400/40',
    },
  };

  return (
    // PageHeader's containerless variant paints its sticky bar using
    // var(--ink-0)/var(--hair), tokens only ever defined by app/page.tsx's
    // own scoped .dd-page stylesheet (its sole other consumer) — undefined
    // here otherwise, which would leave the bar transparent with no border.
    // Mapped locally to this app's real global tokens instead of touching
    // PageHeader.tsx or app/page.tsx's own styling.
    <div
      // Night mode follows Pending Balance's standard palette (ink-0 #0A0C11
      // page, #12151D surfaces, #1A1E29 inner/hover, #262B38 hairlines);
      // light mode keeps the global tokens.
      className="flex h-full min-w-0 flex-col overflow-y-auto px-4 pb-6 [--tq-ink-0:var(--background)] [--tq-hair:var(--border)] md:overflow-hidden md:px-[28px] md:pb-8 dark:bg-[#0A0C11] dark:[--tq-hair:#262B38] dark:[--tq-ink-0:#0A0C11]"
      style={{ '--ink-0': 'var(--tq-ink-0)', '--hair': 'var(--tq-hair)' } as React.CSSProperties}
    >
      <div className={`mx-auto flex w-full min-w-0 max-w-[1400px] flex-1 flex-col md:overflow-hidden ${pageInClass}`}>
        <style>{TIX_IN_CSS}</style>
        {/* Hand-built rather than the shared PageHeader — this pass needs a
            title size bigger than PageHeader's fixed 22px (see mockup), and
            PageHeader's own styling can't be touched (shared with Operations
            Overview). Matches [id]/page.tsx's own header, which is
            hand-built for the same reason (its own composability needs). */}
        <div
          className="sticky top-0 z-20 mb-[22px] flex flex-col items-start gap-2 border-b pb-[14px] pt-14 md:flex-row md:items-end md:justify-between md:pt-[14px]"
          style={{ background: 'var(--ink-0)', borderColor: 'var(--hair)' }}
        >
          <h1 className="truncate text-[20px] font-bold leading-tight text-foreground">Tickets</h1>
          <div className="flex w-full shrink-0 items-center justify-end gap-3 md:w-auto">
            <button
              type="button"
              onClick={() => load()}
              aria-label="Refresh"
              title="Refresh"
              className="flex h-[22px] w-[22px] items-center justify-center rounded-md border border-[#DEE1E8] dark:border-[#262B38] bg-[#F1F2F5] dark:bg-[#1A1E29] text-foreground hover:text-[var(--ui-accent)] hover:border-[var(--ui-accent)]"
            >
              <RefreshCw size={11} />
            </button>
            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle light and dark mode"
              title="Toggle light and dark mode"
              className="flex h-[22px] w-[22px] items-center justify-center rounded-md border border-[#DEE1E8] dark:border-[#262B38] bg-[#F1F2F5] dark:bg-[#1A1E29] text-foreground hover:text-[var(--ui-accent)] hover:border-[var(--ui-accent)]"
            >
              {theme === 'dark' ? <Sun size={11} /> : <Moon size={11} />}
            </button>
            <AccountMenu compact />
          </div>
        </div>

        {/* KPI summary — each card filters the table. */}
        <div className="mb-4 grid shrink-0 grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {kpiCards.map((k) => {
            const tone = TONE[k.tone];
            const active = activeKpi === k.key;
            return (
              <button
                key={k.key}
                type="button"
                onClick={() => applyKpi(k.key)}
                aria-pressed={active}
                className={`min-w-0 rounded-xl border px-4 py-3 text-left transition-shadow hover:shadow-sm ${tone.card} ${active ? tone.active : ''}`}
              >
                <div className={`mb-1 text-[11px] font-medium ${tone.title}`}>{k.title}</div>
                <div className={`text-[24px] font-bold leading-tight ${tone.value}`}>{tickets ? k.value : '−'}</div>
                <div className={`mt-0.5 truncate text-[11px] ${tone.sub}`} title={k.sub}>
                  {tickets ? k.sub : ' '}
                </div>
              </button>
            );
          })}
        </div>

        {/* One row: search + Status / Team / Priority / Type / Sort dropdowns + Announcement + All / My tickets */}
        <div className="mb-4 flex shrink-0 flex-wrap items-center gap-2">
          <div className="relative min-w-[180px] flex-1">
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                clearKpi();
              }}
              placeholder="Search"
              aria-label="Search leader, ticket, agent ID or TXN ID"
              className="w-full rounded-lg border border-border dark:border-[#262B38] bg-card dark:bg-[#12151D] py-1.5 pl-9 pr-3 text-[12.5px] text-foreground placeholder:text-muted-foreground/70 focus:border-foreground focus:outline-none"
            />
          </div>
          {/* Status (was a row of chips): default Open; counts as before, none for the closed statuses */}
          <FilterSelect
            ariaLabel="Status"
            value={chip}
            onChange={(v) => {
              setChip(v);
              clearKpi();
            }}
            options={CHIPS.map((c) => ({
              value: c.value,
              label: `Status: ${c.label}${c.value !== 'all' && c.value !== 'settled' && c.value !== 'rejected' && c.value !== 'closed_no_response' ? ` (${chipCounts[c.value]})` : ''}`,
            }))}
          />
          <FilterSelect
            ariaLabel="Team"
            value={team}
            onChange={(v) => {
              setTeam(v);
              clearKpi();
            }}
            options={[
              { value: 'all', label: 'Team: All' },
              { value: 'OPS', label: 'Team: Operations' },
              { value: 'ACC', label: 'Team: Account' },
            ]}
          />
          <FilterSelect
            ariaLabel="Priority"
            value={priority}
            onChange={(v) => {
              setPriority(v);
              clearKpi();
            }}
            options={[
              { value: 'all', label: 'Priority: All' },
              { value: 'urgent', label: 'Priority: Urgent' },
              { value: 'moderate', label: 'Priority: Moderate' },
              { value: 'normal', label: 'Priority: Normal' },
            ]}
          />
          <FilterSelect
            ariaLabel="Type"
            value={type}
            onChange={(v) => {
              setType(v);
              clearKpi();
            }}
            options={[{ value: 'all' as const, label: 'Type: All' }, ...(Object.keys(TYPE_LABEL) as TicketType[]).map((k) => ({ value: k, label: `Type: ${TYPE_LABEL[k]}` }))]}
          />
          <FilterSelect
            ariaLabel="Sort"
            value={sort}
            onChange={setSort}
            options={[
              { value: 'default', label: closedView ? 'Sort: Newest first' : 'Sort: Urgent, then oldest' },
              { value: 'oldest', label: 'Sort: Oldest first' },
              { value: 'newest', label: 'Sort: Newest first' },
              { value: 'activity', label: 'Sort: Recent activity' },
            ]}
          />
          {/* Announcement → every leader's bell in the agent app (announcements.send) */}
          {canAnnounce && (
            <button
              type="button"
              onClick={() => setAnnounceOpen(true)}
              className="ml-auto inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-border dark:border-[#262B38] bg-card dark:bg-[#12151D] px-3 py-[5px] text-[12px] font-medium text-foreground hover:bg-muted/40"
            >
              <Megaphone className="h-3.5 w-3.5 text-[color:var(--product-accent)]" />
              Announcement
            </button>
          )}
          <div className={`${canAnnounce ? '' : 'ml-auto '}inline-flex rounded-lg border border-border dark:border-[#262B38] bg-muted/40 dark:bg-[#1A1E29] p-0.5`} role="group" aria-label="Ticket scope">
            {(['all', 'mine'] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => {
                  setScope(s);
                  clearKpi();
                }}
                aria-pressed={scope === s}
                className={`whitespace-nowrap rounded-md px-3 py-1 text-[12px] font-medium ${scope === s ? 'bg-card dark:bg-[#12151D] text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}
              >
                {s === 'all' ? 'All tickets' : 'My tickets'}
                {s === 'mine' && <span className="ml-1 text-muted-foreground">{myOpenCount}</span>}
              </button>
            ))}
          </div>
          <button
            type="button"
            disabled={exporting || tickets === null || !rows.length}
            onClick={() => {
              setExporting(true);
              setExportError(false);
              exportTickets(rows, CHIPS.find((c) => c.value === chip)?.label ?? 'All')
                .catch(() => setExportError(true))
                .finally(() => setExporting(false));
            }}
            aria-label="Export to Excel"
            title={exportError ? 'Export failed — try again' : 'Export what the filters show'}
            // Icon only (tooltip says Export) so the one-line filter row keeps its room.
            className={`${EXPORT_BUTTON_CLASS.replace(/\bxl:\S+/g, '')} ${exportError ? 'border-rose-300 text-rose-600' : ''}`}
          >
            {exporting ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />}
          </button>
        </div>

        {error && <div className="mb-4 shrink-0 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700">{error}</div>}
        {actionError && (
          <div className="mb-3 flex shrink-0 items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs font-medium text-amber-800">
            {actionError}
            <button type="button" onClick={() => setActionError(null)} className="text-amber-800/70 hover:text-amber-900">
              Dismiss
            </button>
          </div>
        )}

        {tickets === null && !error && (
          <div className="flex flex-1 items-center justify-center py-16 text-muted-foreground">
            <Loader2 size={20} className="animate-spin" />
          </div>
        )}

        {tickets !== null && (
          <>
            <div ref={tableScrollRef} className={`min-h-[320px] flex-1 overflow-auto rounded-xl border border-border dark:border-[#262B38] bg-card dark:bg-[#12151D] ${tableInClass}`}
              onScroll={(e) => {
                setHeadScrolled(e.currentTarget.scrollTop > 0);
                setListScroll(listQuery, e.currentTarget.scrollTop);
              }}
            >
              <table className="w-full min-w-[900px] border-collapse">
                <thead className={`tix-head sticky top-0 z-10 bg-card dark:bg-[#12151D] ${headScrolled ? 'is-scrolled' : ''}`}>
                  <tr className="border-b border-border dark:border-[#262B38]">
                    <th className="w-12 px-4 py-3 text-left">
                      <input
                        ref={selectAllRef}
                        type="checkbox"
                        aria-label="Select all"
                        checked={allSelected}
                        onChange={() => setSelected(allSelected ? new Set() : new Set(rows.map((t) => t.id)))}
                        className="h-3.5 w-3.5 cursor-pointer accent-[var(--ui-accent)]"
                      />
                    </th>
                    {['Leader', 'Concern', 'Age', 'Priority', 'Assignee', 'Status'].map((h) => (
                      <th key={h} className="whitespace-nowrap px-4 py-3 text-left text-[11px] font-semibold text-muted-foreground">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-4 py-12 text-center text-xs text-muted-foreground">
                        {scope === 'mine' ? 'No tickets assigned to you match this filter.' : 'No tickets match this filter.'}
                      </td>
                    </tr>
                  )}
                  {rows.map((t) => {
                    const min = ageMinutes(t.createdAt, now);
                    const sm = STATUS_META[t.status];
                    const unread = t.hasUnread && isOpen(t);
                    const open = () => {
                      // Back on the ticket can then go back in history to this
                      // exact list entry (URL with filters, scroll kept above).
                      setListScroll(listQuery, tableScrollRef.current?.scrollTop ?? 0);
                      setOpenedFromList(t.id);
                      router.push(`/staff/tickets/${t.id}`);
                    };
                    return (
                      <tr
                        key={t.id}
                        onClick={open}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') open();
                        }}
                        tabIndex={0}
                        className={`cursor-pointer border-b border-border dark:border-[#262B38] transition-colors last:border-0 hover:bg-muted/30 dark:hover:bg-[#1A1E29] focus:outline-none focus-visible:bg-muted/40 dark:bg-[#1A1E29] ${
                          unread ? 'bg-slate-50 dark:bg-[#1A1E29]' : ''
                        }`}
                      >
                        <td className="px-4 py-4" onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            aria-label={`Select ${formatTicketId(t.id)}`}
                            checked={selected.has(t.id)}
                            onChange={() =>
                              setSelected((prev) => {
                                const next = new Set(prev);
                                if (next.has(t.id)) next.delete(t.id);
                                else next.add(t.id);
                                return next;
                              })
                            }
                            className="h-3.5 w-3.5 cursor-pointer accent-[var(--ui-accent)]"
                          />
                        </td>
                        <td className="px-4 py-4">
                          <div className="flex items-center gap-3">
                            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-muted text-[10.5px] dark:bg-[#262B38] font-semibold text-muted-foreground">
                              {initials(t.leaderName)}
                            </span>
                            <div className="min-w-0">
                              <div className="truncate text-[12.5px] font-semibold text-foreground">{t.leaderName ?? '−'}</div>
                              <div className="whitespace-nowrap text-[11px] text-muted-foreground">
                                {formatTicketId(t.id)} · {TEAM_LABEL[teamOf(t)]}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-4">
                          {/* Text keeps its place whether read or unread: each line
                              always reserves its bold width (StableWeight), and the
                              dot sits in a fixed slot on the right. */}
                          <div className="flex items-start gap-3">
                            <div className="min-w-0">
                              <div className="whitespace-nowrap text-[12.5px] text-foreground">
                                <StableWeight text={TYPE_LABEL[t.title]} weight={unread ? 'font-bold' : 'font-medium'} reserve="font-bold" />
                                {unread && <span className="sr-only"> (unread)</span>}
                              </div>
                              <div className={`whitespace-nowrap text-[11px] ${unread ? 'text-foreground' : 'text-muted-foreground'}`}>
                                <StableWeight text={activityText(t, meId, now)} weight={unread ? 'font-semibold' : 'font-normal'} reserve="font-semibold" />
                              </div>
                            </div>
                            <span className={`ml-auto mt-[5px] h-1.5 w-1.5 shrink-0 rounded-full ${unread ? 'bg-blue-600' : 'bg-transparent'}`} aria-hidden />
                          </div>
                        </td>
                        <td className={`whitespace-nowrap px-4 py-4 text-[12.5px] ${ageClass(t, slaMinutes(t, now))}`} title={new Date(t.createdAt).toLocaleString()}>
                          {formatAge(min)}
                        </td>
                        <td className="whitespace-nowrap px-4 py-4 text-[12px]">
                          {t.priority === 'urgent' ? (
                            <span className={PILL}>
                              <span className="h-1.5 w-1.5 rounded-full bg-rose-500" aria-hidden />
                              Urgent
                            </span>
                          ) : t.priority === 'moderate' ? (
                            <span className="text-foreground/80">Moderate</span>
                          ) : (
                            <span className="text-muted-foreground">Normal</span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-4 py-4" onClick={(e) => t.assignedTo == null && e.stopPropagation()}>
                          {t.assignedTo != null ? (
                            <span className={PILL}>
                              <span className="-ml-1 flex h-5 w-5 items-center justify-center rounded-full bg-foreground text-[8.5px] font-semibold text-background">
                                {initials(t.assigneeName)}
                              </span>
                              {t.assigneeName ?? 'Unknown'}
                            </span>
                          ) : isOpen(t) && t.canSettle ? (
                            <button
                              type="button"
                              onClick={() => claim(t)}
                              disabled={claimingId != null}
                              className="inline-flex items-center gap-1 rounded-full border border-dashed border-muted-foreground/50 bg-card dark:bg-[#12151D] px-3 py-1 text-[11px] font-medium text-foreground hover:border-foreground disabled:opacity-50"
                            >
                              {claimingId === t.id ? <Loader2 size={11} className="animate-spin" /> : '+'} Claim
                            </button>
                          ) : (
                            <span className="text-[12px] text-muted-foreground">−</span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-4 py-4">
                          <span className={PILL}>
                            <span className={`h-1.5 w-1.5 rounded-full ${sm.dot}`} aria-hidden />
                            {sm.label}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Legend */}
            <div className="mt-3 flex shrink-0 flex-wrap items-center gap-x-5 gap-y-1 text-[11px] text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-1.5 w-1.5 rounded-full bg-blue-600" aria-hidden />
                Unread leader reply
              </span>
              <span>Age since created:</span>
              <span>&lt;{AGE_WARN_MIN}m normal</span>
              <span className="font-semibold text-amber-600 dark:text-amber-400">
                {AGE_WARN_MIN}–{AGE_OVERDUE_MIN}m
              </span>
              <span className="font-semibold text-rose-600 dark:text-rose-400">&gt;{AGE_OVERDUE_MIN}m overdue</span>
              {selectedVisible > 0 && <span className="ml-auto text-foreground">{selectedVisible} selected</span>}
            </div>
          </>
        )}
      </div>
      {announceOpen && <AnnouncementsDialog onClose={() => setAnnounceOpen(false)} />}
    </div>
  );
}
