'use client';

// Agent app → bell = staff announcements only (GET /api/leader/announcements).
// One module-level copy shared by the shell (badge) and the dropdown, loaded on
// open, by the shell's visibility-paused poll, pull-to-refresh and opening the
// bell. Every request is a BACKGROUND one: it never counts as activity, so an
// open app still times out (see notesApp / backgroundPoll).
import { useSyncExternalStore } from 'react';
import { BACKGROUND_POLL_HEADERS } from '@/app/lib/auth/backgroundPoll';
import { redirectIfSessionExpired } from '@/app/lib/notesApp';
import type { LeaderAnnouncementDto } from '@/app/lib/announcements';

type State = { items: LeaderAnnouncementDto[] | null; unread: number; loadedAt: number };
let state: State = { items: null, unread: 0, loadedAt: 0 };
const listeners = new Set<() => void>();
const SERVER: State = { items: null, unread: 0, loadedAt: 0 };
// Read on this device but maybe not saved yet: a load that lands before the
// read POST must not bring the badge back.
const readHere = new Set<number>();

function set(next: State) {
  state = next;
  listeners.forEach((l) => l());
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function useAnnouncements(): State {
  return useSyncExternalStore(subscribe, () => state, () => SERVER);
}

let inflight: Promise<void> | null = null;
export function loadAnnouncements(): Promise<void> {
  if (inflight) return inflight;
  inflight = (async () => {
    try {
      const res = await fetch('/api/leader/announcements', { cache: 'no-store', headers: BACKGROUND_POLL_HEADERS });
      if (res.status === 401) {
        redirectIfSessionExpired(res);
        return;
      }
      if (!res.ok) return;
      const j = (await res.json()) as { items: LeaderAnnouncementDto[]; unread: number };
      const items = j.items.map((i) => (readHere.has(i.id) && !i.read ? { ...i, read: true } : i));
      set({ items, unread: items.filter((i) => !i.read).length, loadedAt: Date.now() });
    } catch {
      // offline: keep what we have
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

// Optimistic: the badge drops at once; the server write is fire-and-forget
// (a failed write just shows it unread again on the next load).
export function markAnnouncementsRead(ids: number[] | 'all') {
  const items = state.items ?? [];
  const target = ids === 'all' ? items.filter((i) => !i.read).map((i) => i.id) : ids.filter((id) => items.some((i) => i.id === id && !i.read));
  if (!target.length) return;
  target.forEach((id) => readHere.add(id));
  const next = items.map((i) => (target.includes(i.id) ? { ...i, read: true } : i));
  set({ ...state, items: next, unread: next.filter((i) => !i.read).length });
  void fetch('/api/leader/announcements/read', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...BACKGROUND_POLL_HEADERS },
    body: JSON.stringify(ids === 'all' ? { all: true } : { ids: target }),
  }).catch(() => {});
}
