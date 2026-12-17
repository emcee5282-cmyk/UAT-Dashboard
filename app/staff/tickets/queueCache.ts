// Module-level memory shared by the staff Tickets list (page.tsx) and the
// thread view ([id]/page.tsx) — both live under the same client bundle, so
// this survives client-side navigation between them (not a full reload).
//
// - Last loaded queue: the list renders it immediately on remount instead
//   of flashing the loading spinner, then refreshes in the background.
// - "Returning from a thread" flag: the list plays its open transition only
//   when entered from elsewhere (sidebar, link); coming back from a ticket
//   it just swaps in with no animation, per explicit instruction.

// Row shape is owned by page.tsx (its local StaffTicketRow) — stored untyped.
let cachedQueue: { tickets: unknown[]; meId: number | null } | null = null;
let leftThreadAt = 0;

// The thread view must have been left this recently for the list to count
// as "coming back from it" — stops a stale flag (thread → some other page →
// Tickets later) from suppressing the open transition.
const RETURN_WINDOW_MS = 3000;

export function getCachedQueue() {
  return cachedQueue;
}

export function setCachedQueue(tickets: unknown[], meId: number | null) {
  cachedQueue = { tickets, meId };
}

export function markLeftThread() {
  leftThreadAt = Date.now();
}

// Set while a ticket thread is mounted. In the production build the list
// renders BEFORE the thread's unmount cleanup runs (browser back included),
// so "thread still mounted" is the reliable "coming back from it" signal;
// leftThreadAt covers the opposite order (dev / slower transitions).
let threadMounted = false;

export function setThreadMounted(mounted: boolean) {
  threadMounted = mounted;
  if (!mounted) leftThreadAt = Date.now();
}

// Read-and-clear, so only the first list mount after leaving a thread skips
// the transition.
export function consumeReturningFromThread(): boolean {
  const returning = threadMounted || Date.now() - leftThreadAt < RETURN_WINDOW_MS;
  leftThreadAt = 0;
  return returning;
}

// ---- List view state for "Back to tickets" ----
// Rule: filters + search survive only going BACK to the list within the
// same page session (in-app Back, Esc, browser Back). A fresh open of the
// list — new tab, hard refresh, typed/bookmarked URL — always starts at the
// defaults. The list keeps its filters in the URL query (page.tsx) so
// history entries carry them; the last query is remembered here in module
// memory only (gone on reload, by design) for the detail page's Back
// fallback, along with the table's scroll position for that exact query.
let listQuery = '';
let listScroll: { query: string; top: number } | null = null;
// Ticket opened from a list row — the detail page's Back can then simply
// go back in history (router.back) to that same list entry.
let openedFromListId: number | null = null;
let listMountedThisDocument = false;

export function setListQuery(query: string) {
  listQuery = query;
}

export function getListQuery(): string {
  return listQuery;
}

// True when this list render is the document's own first page — i.e. the
// browser loaded /staff/tickets itself (new tab, reload, typed URL) rather
// than arriving by client-side navigation. Always true on the server: a
// server render IS a document load, and the client's hydrating render must
// agree with it (both start at the defaults). Pure — safe in a useState
// initializer under Strict Mode; markListMounted() runs from an effect.
export function isFreshListEntry(): boolean {
  if (typeof window === 'undefined') return true;
  if (listMountedThisDocument) return false;
  try {
    const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
    return !!nav && new URL(nav.name).pathname === window.location.pathname;
  } catch {
    return false;
  }
}

export function markListMounted() {
  listMountedThisDocument = true;
}

export function setListScroll(query: string, top: number) {
  listScroll = { query, top };
}

export function getListScroll(query: string): number {
  return listScroll && listScroll.query === query ? listScroll.top : 0;
}

export function setOpenedFromList(ticketId: number | null) {
  openedFromListId = ticketId;
}

export function wasOpenedFromList(ticketId: number): boolean {
  return openedFromListId === ticketId;
}
