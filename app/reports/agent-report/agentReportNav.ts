'use client';

// Agent Report navigation — URLs for the 3 levels, the "keep my place"
// memory (per line + leader + group), the client-side data cache, and this
// session's Back / Forward history for the path bar.
//
// URLs follow the app's product routing (the URL prefix decides the active
// product — see productRoutes.getActiveProduct), so the existing
// Cashout / Send Money switcher and the sidebar keep working unchanged:
//   LEADER  /reports/agent-report                (Send Money: /sendmoney/reports/agent-report)
//   GROUP   /reports/agent-report/<leader>        table of the leader's groups
//   SHOP    /reports/agent-report/<leader>/<group> table of the group's shops (last level)
//
// Everything here is module state: it lives for the browser tab's SPA
// session and does not need to survive a full reload (spec §1.4) — except
// the Back / Forward stack, which is mirrored to sessionStorage so the path
// bar's arrows stay right after a refresh.
import type { AgentReportResponse, LeaderLedger } from '@/app/lib/agentReport';

export type Product = 'cashout' | 'sendmoney';

export const reportBase = (product: Product) => (product === 'cashout' ? '/reports/agent-report' : '/sendmoney/reports/agent-report');
export const lineLabel = (product: Product) => (product === 'cashout' ? 'Cashout' : 'Send Money');

const seg = (s: string) => encodeURIComponent(s);
export const leaderUrl = (product: Product, leader: string) => `${reportBase(product)}/${seg(leader)}`;
export const groupUrl = (product: Product, leader: string, group: string) => `${leaderUrl(product, leader)}/${seg(group)}`;

// Route params may arrive encoded or already decoded — decode once, safely.
export function decodeSegment(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

const key = (product: Product, leader: string) => `${product}:${leader.trim().toLowerCase()}`;

// ---- each page's place: expanded row + table and page scroll ----
export type Place = { open: string | null; top: number; left: number; page: number };
const EMPTY_PLACE: Place = { open: null, top: 0, left: 0, page: 0 };
const places = new Map<string, Place>();
export const placeKey = (product: Product, leader = '', group = '') => [product, leader.trim().toLowerCase(), group.trim().toLowerCase()].join('|');
export const getPlace = (k: string): Place => places.get(k) ?? EMPTY_PLACE;
export const savePlace = (k: string, patch: Partial<Place>) => {
  places.set(k, { ...getPlace(k), ...patch });
};
export const resetPlace = (k: string) => places.delete(k);

// ---- BY SHOP "merge wallets" tick box — off by default, kept for the session ----
let mergeWallets = false;
export const getMergeWallets = () => mergeWallets;
export const setMergeWallets = (on: boolean) => {
  mergeWallets = on;
};

// ---- data cache (cleared by Refresh) — returning to a level is instant
// and the saved place can be restored without a loading flash. ----
const reportCache = new Map<Product, AgentReportResponse>();
const ledgerCache = new Map<string, LeaderLedger>();
export const cachedReport = (product: Product) => reportCache.get(product) ?? null;
export const cacheReport = (product: Product, data: AgentReportResponse) => reportCache.set(product, data);
export const cachedLedger = (product: Product, leader: string) => ledgerCache.get(key(product, leader)) ?? null;
export const cacheLedger = (product: Product, leader: string, data: LeaderLedger) => ledgerCache.set(key(product, leader), data);
export const dropLedger = (product: Product, leader: string) => ledgerCache.delete(key(product, leader));

// ---- Back / Forward history (this session, Agent Report pages only) ----
// Every Agent Report location is recorded as the page shows it. A browser
// popstate (our Back / Forward buttons call router.back/forward, which fire
// it too) moves the pointer instead of pushing.
type Hist = { stack: string[]; idx: number };
const HIST_KEY = 'agent-report-history';
let hist: Hist | null = null;
let popped = false;
let mounted = 0;
let lastUnmount = 0;
let firstMountSinceLoad = true;

if (typeof window !== 'undefined') {
  window.addEventListener('popstate', () => {
    popped = true;
  });
}

function persist() {
  try {
    sessionStorage.setItem(HIST_KEY, JSON.stringify(hist));
  } catch {
    /* storage blocked — the arrows still work for this page view */
  }
}

function restoreAfterReload(url: string): Hist | null {
  try {
    const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
    if (nav?.type !== 'reload') return null;
    const saved = JSON.parse(sessionStorage.getItem(HIST_KEY) ?? 'null') as Hist | null;
    if (saved && Array.isArray(saved.stack) && saved.stack[saved.idx] === url) return saved;
  } catch {
    /* ignore */
  }
  return null;
}

// A report page mounted / unmounted. Entering Agent Report from another page
// starts a fresh history (Back is disabled on the first location).
export function shellMounted(url: string) {
  const internal = mounted > 0 || Date.now() - lastUnmount < 1500;
  mounted++;
  if (firstMountSinceLoad) {
    firstMountSinceLoad = false;
    hist = restoreAfterReload(url);
  } else if (!internal) {
    hist = null;
  }
  if (!hist) {
    hist = { stack: [url], idx: 0 };
    popped = false;
    persist();
  }
}

export function shellUnmounted() {
  mounted = Math.max(0, mounted - 1);
  lastUnmount = Date.now();
}

export function recordLocation(url: string): { canBack: boolean; canForward: boolean } {
  if (!hist) hist = { stack: [url], idx: 0 };
  const h = hist;
  if (h.stack[h.idx] !== url) {
    if (popped && h.stack[h.idx - 1] === url) {
      h.idx--;
    } else if (popped && h.stack[h.idx + 1] === url) {
      h.idx++;
    } else {
      h.stack = h.stack.slice(0, h.idx + 1);
      h.stack.push(url);
      h.idx = h.stack.length - 1;
    }
    persist();
  }
  popped = false;
  return { canBack: h.idx > 0, canForward: h.idx < h.stack.length - 1 };
}
