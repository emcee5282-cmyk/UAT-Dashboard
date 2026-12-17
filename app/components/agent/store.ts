'use client';

// Agent app data shared across tabs (module-level, so it survives client
// navigation between /tickets and /leader/*): the leader's tickets
// (GET /api/tickets), their shops (GET /api/agents/search, already scoped
// to the leader's roster) and cross-tab actions (open a ticket / the New
// ticket form after switching to the Tickets tab).
import { useSyncExternalStore } from 'react';
import { BACKGROUND_POLL_HEADERS } from '@/app/lib/auth/backgroundPoll';
import { redirectIfSessionExpired } from '@/app/lib/notesApp';
import type { AgentShopStatus } from '@/app/lib/agentShopStatus';

export type TicketStatus = 'pending' | 'ongoing' | 'settled' | 'rejected' | 'closed_no_response';
export type TicketTitle = 'agent_concern' | 'shop_replacement' | 'adding_new_account' | 'topup_request' | 'settlement_request';

export type TicketRow = {
  id: number;
  title: TicketTitle;
  issueType: string | null;
  agentIds: number[] | null;
  shopIds: number[] | null;
  numShops: number | null;
  requestAmount: string | null;
  requestWallet: string | null;
  requestShopCode: string | null;
  status: TicketStatus;
  priority: 'urgent' | 'moderate' | 'normal';
  // Staff-set "Urgent": the team needs this leader's reply quickly (0058).
  replyUrgentAt: string | null;
  createdAt: string;
  hasUnread: boolean;
  lastMessageId: number | null;
  lastMessageAt: string | null;
  lastMessageText: string | null;
  lastMessageSenderRole: 'leader' | 'staff' | 'system' | null;
};

export type Shop = {
  id: number;
  agentCode: string;
  product: 'cashout' | 'sendmoney';
  wallet: string;
  status: AgentShopStatus;
};

function createStore<T>(initial: T) {
  let value = initial;
  const ls = new Set<() => void>();
  return {
    get: () => value,
    set(next: T) {
      value = next;
      ls.forEach((f) => f());
    },
    subscribe(f: () => void) {
      ls.add(f);
      return () => {
        ls.delete(f);
      };
    },
  };
}

function useStore<T>(s: { get: () => T; subscribe: (f: () => void) => () => void }, server: T): T {
  return useSyncExternalStore(s.subscribe, s.get, () => server);
}

/* ---------------- tickets (paged; GET /api/tickets?limit/cursor/status/q/since) ---------------- */
// One cached list per filter (status + search). Rows are server-ordered
// (latest activity first). Never the full list: 30 per page, and the 9 s
// poll asks only for tickets changed since the last poll (?since=), which
// are updated in place / moved to the top.
export const PAGE_SIZE = 30;
export type ListStatus = 'all' | TicketStatus;
export type Counts = Record<'all' | TicketStatus, number>;
export type TicketList = { rows: TicketRow[] | null; next: string | null; loadingMore: boolean; error: boolean };
type PageResp = { tickets: TicketRow[]; nextCursor: string | null; counts: Counts; unreadCount: number; serverTime: string };

const EMPTY_LIST: TicketList = { rows: null, next: null, loadingMore: false, error: false };
const listKey = (status: ListStatus, q: string) => `${status}|${q}`;
const ticketState = createStore<{ lists: Map<string, TicketList>; counts: Counts | null; unread: number }>({ lists: new Map(), counts: null, unread: 0 });
let since: string | null = null;
const inflight = new Map<string, Promise<void>>();

function setLists(f: (lists: Map<string, TicketList>) => void, meta?: Partial<{ counts: Counts; unread: number }>) {
  const cur = ticketState.get();
  const lists = new Map(cur.lists);
  f(lists);
  ticketState.set({ ...cur, ...meta, lists });
}
const applyMeta = (d: PageResp) => {
  if (d.serverTime) since ??= d.serverTime;
  return { counts: d.counts, unread: d.unreadCount };
};

// Admin support view (tickets.leaderView, no tickets.raise): the server
// has no leader paging for staff accounts and returns its normal full list
// (no counts / cursor / serverTime, raw statuses). Shape it like a single
// page: leader-facing statuses, counts and unread from the rows, the chip
// and search applied here. `since` stays unset, so the poll reloads this
// list — the old leader page's behavior for this view.
function fromUnpaged(raw: PageResp, status: ListStatus, q: string): PageResp {
  const all = (raw.tickets ?? []).map((t) => (String(t.status) === 'waiting_on_leader' ? { ...t, status: 'ongoing' as const } : t));
  const counts: Counts = { all: all.length, pending: 0, ongoing: 0, settled: 0, rejected: 0, closed_no_response: 0 };
  for (const t of all) if (t.status in counts) counts[t.status]++;
  const query = q.trim().toLowerCase().replace(/^#/, '');
  const tickets = all.filter(
    (t) =>
      (status === 'all' || t.status === status) &&
      (!query || String(t.id) === query.replace(/^0+/, '') || (t.issueType ?? '').toLowerCase().includes(query) || (t.lastMessageText ?? '').toLowerCase().includes(query))
  );
  return { tickets, nextCursor: null, counts, unreadCount: all.filter((t) => t.hasUnread).length, serverTime: '' };
}
const qs = (p: Record<string, string | number | null | undefined>) =>
  Object.entries(p)
    .filter(([, v]) => v != null && v !== '' && v !== 'all')
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
    .join('&');

export function useTicketList(status: ListStatus, q: string): TicketList {
  const s = useStore(ticketState, ticketState.get());
  return s.lists.get(listKey(status, q)) ?? EMPTY_LIST;
}
export function useTicketMeta() {
  const s = useStore(ticketState, ticketState.get());
  return { counts: s.counts, unread: s.unread };
}
// Rows of the unfiltered list (notifications feed, delivered acks).
export function useTickets(): { rows: TicketRow[] | null; error: boolean } {
  const l = useTicketList('all', '');
  return { rows: l.rows, error: l.error };
}

// First 30 of a filter. A cached list for it shows at once and is replaced
// by the fresh first 30 when they arrive.
export function loadFirstPage(status: ListStatus, q: string, signal?: AbortSignal): Promise<void> {
  const key = listKey(status, q);
  if (!signal && inflight.has(key)) return inflight.get(key)!;
  const p = fetch(`/api/tickets?${qs({ limit: PAGE_SIZE, status, q })}`, { headers: BACKGROUND_POLL_HEADERS, cache: 'no-store', signal })
    .then(redirectIfSessionExpired)
    .then((r) => (r.ok ? (r.json() as Promise<PageResp>) : Promise.reject(new Error('http'))))
    .then((raw) => {
      const d = raw.serverTime ? raw : fromUnpaged(raw, status, q);
      setLists((l) => l.set(key, { rows: d.tickets, next: d.nextCursor, loadingMore: false, error: false }), applyMeta(d));
    })
    .catch((e) => {
      if ((e as Error)?.name === 'AbortError') return;
      if (!ticketState.get().lists.get(key)?.rows) setLists((l) => l.set(key, { ...EMPTY_LIST, error: true }));
    })
    .finally(() => inflight.delete(key));
  if (!signal) inflight.set(key, p);
  return p;
}

// Next 30 (sentinel reached).
export function loadNextPage(status: ListStatus, q: string): Promise<void> {
  const key = listKey(status, q);
  const cur = ticketState.get().lists.get(key);
  if (!cur?.rows || !cur.next || cur.loadingMore) return Promise.resolve();
  setLists((l) => l.set(key, { ...cur, loadingMore: true }));
  return fetch(`/api/tickets?${qs({ limit: PAGE_SIZE, status, q, cursor: cur.next })}`, { headers: BACKGROUND_POLL_HEADERS, cache: 'no-store' })
    .then(redirectIfSessionExpired)
    .then((r) => (r.ok ? (r.json() as Promise<PageResp>) : Promise.reject()))
    .then((d) =>
      setLists((l) => {
        const now = l.get(key) ?? cur;
        const seen = new Set((now.rows ?? []).map((r) => r.id));
        l.set(key, { rows: [...(now.rows ?? []), ...d.tickets.filter((t) => !seen.has(t.id))], next: d.nextCursor, loadingMore: false, error: false });
      }, applyMeta(d))
    )
    .catch(() => setLists((l) => l.set(key, { ...(l.get(key) ?? cur), loadingMore: false })));
}

const activity = (t: TicketRow) => new Date(t.lastMessageAt ?? t.createdAt).getTime();

// Poll: tickets changed since the last poll → update in place / move to top
// in every cached list (inserted only where the row matches the list's
// status; search lists only update rows they already hold).
let polling = false;
export function pollTicketChanges(): Promise<void> {
  if (!since) return loadFirstPage('all', '');
  if (polling) return Promise.resolve();
  polling = true;
  return fetch(`/api/tickets?${qs({ since, limit: 100 })}`, { headers: BACKGROUND_POLL_HEADERS, cache: 'no-store' })
    .then(redirectIfSessionExpired)
    .then((r) => (r.ok ? (r.json() as Promise<PageResp>) : Promise.reject()))
    .then((d) => {
      since = d.serverTime;
      const changed = [...d.tickets].sort((a, b) => activity(b) - activity(a) || b.id - a.id);
      const cur = ticketState.get();
      const metaSame = JSON.stringify(cur.counts) === JSON.stringify(d.counts) && cur.unread === d.unreadCount;
      if (!changed.length && metaSame) return;
      setLists(
        (lists) => {
          if (!changed.length) return;
          const byId = new Map(changed.map((t) => [t.id, t]));
          for (const [key, list] of lists) {
            if (!list.rows) continue;
            const [status, q] = key.split('|') as [ListStatus, string];
            const fits = (t: TicketRow) => status === 'all' || t.status === status;
            const prev = new Map(list.rows.map((r) => [r.id, r]));
            // Same activity = only the row changed (status, staff "Urgent"):
            // update it where it is. New activity moves it to the top.
            const inPlace = (t: TicketRow) => {
              const p = prev.get(t.id);
              return !!p && activity(p) === activity(t);
            };
            const top = changed.filter((t) => fits(t) && (prev.has(t.id) || !q) && !inPlace(t));
            const rest = list.rows.flatMap((r) => {
              const c = byId.get(r.id);
              if (!c) return [r];
              return inPlace(c) && fits(c) ? [c] : [];
            });
            const rows = [...top, ...rest];
            if (rows.length !== list.rows.length || rows.some((r, i) => r !== list.rows![i])) lists.set(key, { ...list, rows });
          }
        },
        { counts: d.counts, unread: d.unreadCount }
      );
    })
    .catch(() => {})
    .finally(() => {
      polling = false;
    });
}

// Something changed from this client (message sent, ticket created).
export function refreshTicketRow(id?: number): Promise<void> {
  void id;
  return pollTicketChanges();
}
export const loadTickets = () => pollTicketChanges();

// Local "read" until the next poll confirms it (the ack is sent separately).
export function markTicketReadLocal(ids: number[]) {
  const set = new Set(ids);
  const cur = ticketState.get();
  let cleared = 0;
  const lists = new Map(cur.lists);
  const was = new Set<number>();
  for (const [key, list] of lists) {
    if (!list.rows?.some((r) => set.has(r.id) && r.hasUnread)) continue;
    lists.set(key, {
      ...list,
      rows: list.rows.map((r) => {
        if (!set.has(r.id) || !r.hasUnread) return r;
        was.add(r.id);
        return { ...r, hasUnread: false };
      }),
    });
  }
  cleared = was.size;
  if (!cleared) return;
  ticketState.set({ ...cur, lists, unread: Math.max(0, cur.unread - cleared) });
}

/* ---------------- shops ---------------- */
const shopsStore = createStore<Shop[] | null>(null);
export const useShops = () => useStore(shopsStore, null);
let shopsPromise: Promise<void> | null = null;
// force: refetch even if loaded already (pull-to-refresh).
export function loadShops(force = false): Promise<void> {
  if (force) shopsPromise = null;
  shopsPromise ??= fetch('/api/agents/search', { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : Promise.reject()))
    .then((d) => shopsStore.set((d.agents ?? []) as Shop[]))
    .catch(() => {
      shopsPromise = null;
    });
  return shopsPromise;
}

/* ---------------- cross-tab actions ---------------- */
// Set before router.push('/tickets'); the Tickets tab consumes it on mount.
export const pendingAction = { openTicket: null as number | null, openNew: false, flash: null as number | null };

// Newest message id the ticket list knows for one ticket (any loaded list).
// The open chat uses it to fetch right away when a badge/dot appears, so the
// indicator never shows before the message itself.
export function useListLastMessageId(id: number | null): number {
  const s = useStore(ticketState, ticketState.get());
  if (id == null) return 0;
  let best = 0;
  for (const list of s.lists.values()) {
    const row = list.rows?.find((r) => r.id === id);
    if (row?.lastMessageId && row.lastMessageId > best) best = row.lastMessageId;
  }
  return best;
}
