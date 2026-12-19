'use client';

// Agent app → Terms & conditions state (GET /api/leader/tnc), one module-level
// copy shared by the shell's NEW badge, the account dropdown row, the Terms
// sheet and the Balance gate. Server state only (never localStorage). Loaded
// when the shell mounts (once per page open) and after accepting — no polling.
// The load is a BACKGROUND request (never counts as activity); "I Agree" is a
// real user action, so it isn't.
import { useSyncExternalStore } from 'react';
import { BACKGROUND_POLL_HEADERS } from '@/app/lib/auth/backgroundPoll';
import { redirectIfSessionExpired } from '@/app/lib/notesApp';
import { needsTncAccept, type AgentTnc } from '@/app/lib/tnc';

let state: AgentTnc | null = null;
const listeners = new Set<() => void>();
function set(next: AgentTnc | null) {
  state = next;
  listeners.forEach((l) => l());
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function useTnc(): AgentTnc | null {
  return useSyncExternalStore(subscribe, () => state, () => null);
}

// NEW badge: an active version this account hasn't accepted.
export function useTncNew(): boolean {
  const t = useTnc();
  return !!t && needsTncAccept(t.version, t.accepted && t.version != null ? [t.version] : []);
}

let inflight: Promise<AgentTnc | null> | null = null;
export function loadTnc(): Promise<AgentTnc | null> {
  if (inflight) return inflight;
  inflight = (async () => {
    try {
      const res = await fetch('/api/leader/tnc', { cache: 'no-store', headers: BACKGROUND_POLL_HEADERS });
      if (res.status === 401) {
        redirectIfSessionExpired(res);
        return state;
      }
      if (!res.ok) return state;
      const j = (await res.json()) as AgentTnc;
      set(j);
      return j;
    } catch {
      return state; // offline: keep what we have
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

// "I Agree": the server accepts whatever version is active NOW, so reload after
// (a newer version may have been published meanwhile — then it still asks).
export async function acceptTnc(): Promise<boolean> {
  const res = await fetch('/api/leader/tnc/accept', { method: 'POST', cache: 'no-store' });
  if (res.status === 401) {
    redirectIfSessionExpired(res);
    return false;
  }
  if (!res.ok) return false;
  const fresh = await loadTnc();
  return !!fresh?.accepted;
}

// Account → Terms & conditions opens the view sheet (rendered by AgentShell).
let sheetOpen = false;
const sheetListeners = new Set<() => void>();
function setSheet(v: boolean) {
  sheetOpen = v;
  sheetListeners.forEach((l) => l());
}
export const openTncSheet = () => setSheet(true);
export const closeTncSheet = () => setSheet(false);
export function useTncSheetOpen(): boolean {
  return useSyncExternalStore(
    (l) => {
      sheetListeners.add(l);
      return () => sheetListeners.delete(l);
    },
    () => sheetOpen,
    () => false
  );
}
