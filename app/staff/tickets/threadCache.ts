// Per-ticket chat cache (module memory — survives client-side navigation,
// not a reload). Reopening a ticket renders this instantly, then only asks
// the server for messages newer than the newest cached id (after_id).
// Bounded so a long session doesn't grow without limit.

const MAX_TICKETS = 30;

export type CachedThread<M> = { messages: M[]; hasMore: boolean };

const cache = new Map<string, CachedThread<unknown>>();

export function getCachedThread<M>(ticketId: string): CachedThread<M> | null {
  return (cache.get(ticketId) as CachedThread<M> | undefined) ?? null;
}

export function setCachedThread<M>(ticketId: string, thread: CachedThread<M>) {
  cache.delete(ticketId); // re-insert = most recently used
  cache.set(ticketId, thread);
  while (cache.size > MAX_TICKETS) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}
