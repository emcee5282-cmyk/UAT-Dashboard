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

// Read-and-clear, so only the first list mount after leaving a thread skips
// the transition.
export function consumeReturningFromThread(): boolean {
  const returning = Date.now() - leftThreadAt < RETURN_WINDOW_MS;
  leftThreadAt = 0;
  return returning;
}
