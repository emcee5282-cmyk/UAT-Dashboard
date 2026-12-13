// Agent app → Missing: rules shared by the API routes and the page
// (client-safe, no imports). Server is the authority on every rule; the page
// uses the same constants only to render.

// Answer window, counted from the moment the sender posted the case. This is
// the DEFAULT (and the window of every case from before migration 0070):
// Settings → Agent App → Missing sets it per case type, for new cases only
// (missing_cases.window_ms). Wallet maintenance pauses it (paused_ms /
// paused_since) — see missingTimeLeft() and app/lib/services/missingTimerService.ts.
export const MISSING_ANSWER_WINDOW_MS = 2 * 60 * 60 * 1000;

// Countdown setting: 30 min to 24 h in 30-minute steps, default 2 h.
export const MISSING_WINDOW_MIN_MINUTES = 30;
export const MISSING_WINDOW_MAX_MINUTES = 24 * 60;
export const MISSING_WINDOW_STEP_MINUTES = 30;
export const MISSING_WINDOW_DEFAULT_MINUTES = 120;
export function validMissingWindowMinutes(n: unknown): n is number {
  return (
    typeof n === 'number' &&
    Number.isInteger(n) &&
    n >= MISSING_WINDOW_MIN_MINUTES &&
    n <= MISSING_WINDOW_MAX_MINUTES &&
    n % MISSING_WINDOW_STEP_MINUTES === 0
  );
}

// Time left on a case at `nowMs`. While its wallet is under maintenance the
// timer is frozen at what was left when the pause started.
export function missingTimeLeft(
  c: { createdAt: string; windowMs: number; pausedMs: number; pausedSince: string | null },
  nowMs: number
): { leftMs: number; paused: boolean } {
  const end = new Date(c.createdAt).getTime() + c.windowMs + c.pausedMs;
  if (c.pausedSince) return { leftMs: Math.max(0, end - new Date(c.pausedSince).getTime()), paused: true };
  return { leftMs: Math.max(0, end - nowMs), paused: false };
}

// No Response / History are kept on the leader's list for this long
// (open cases are always listed — they are at most 2 hours old).
export const MISSING_HISTORY_DAYS = 30;

// Not Received reasons and what each one needs from the leader.
// 'ref' = Correct Reference box (required), 'txt' = Remark box (required).
export const MISSING_REASONS = [
  { label: 'No Statement / No SMS', need: null },
  { label: 'Incorrect Reference', need: 'ref' },
  { label: 'Others', need: 'txt' },
] as const;

export const MISSING_TEXT_MAX = 300;

export type MissingMethod = 'cashout' | 'sendmoney';
export type MissingKind = 'missing' | 'video';

// Wallet the case is about. Required by the sender API (any letter case);
// cases posted before migration 0068 have none (null → shown as "−").
export const MISSING_WALLET_TYPES = ['nagad', 'bkash', 'rocket', 'upay'] as const;
export type MissingWalletType = (typeof MISSING_WALLET_TYPES)[number];
export const MISSING_WALLET_LABEL: Record<MissingWalletType, string> = { nagad: 'Nagad', bkash: 'bKash', rocket: 'Rocket', upay: 'Upay' };
export function parseMissingWalletType(v: unknown): MissingWalletType | null {
  const t = typeof v === 'string' ? v.trim().toLowerCase() : '';
  return (MISSING_WALLET_TYPES as readonly string[]).includes(t) ? (t as MissingWalletType) : null;
}
export function missingWalletLabel(v: MissingWalletType | null | undefined): string {
  return v ? MISSING_WALLET_LABEL[v] : '−';
}
export type MissingAnswerStatus = 'received' | 'not_received';

// Leader list (GET /api/leader/missing): tabs, filters and page size shared
// by the route and the page. The server pages the list (30 at a time).
export const MISSING_PAGE_SIZE = 30;
export const MISSING_EXPORT_MAX = 5000;
export type MissingTab = 'all' | 'missing' | 'vdo' | 'nr' | 'hist';
export const MISSING_TABS: readonly MissingTab[] = ['all', 'missing', 'vdo', 'nr', 'hist'];
// Filter values: open tabs + No Response = method; History = answer status.
export type MissingListFilter = 'all' | 'cashout' | 'send' | 'received' | 'not' | 'nr';

export type MissingListResponse = {
  now: string; // server clock (ISO)
  cases: MissingCaseDto[];
  nextCursor: string | null; // null = no more pages
  // First page only (no cursor): totals over EVERY matching case + the
  // leader's highest case id (for the "N new cases" banner).
  summary: { count: number; total: number; maxId: number } | null;
  // Wallets under maintenance right now (their timers are paused).
  maintenance: MissingWalletType[];
};

// One case as the leader API sends it.
export type MissingCaseDto = {
  id: number;
  shopName: string;
  reference: string;
  amount: number;
  method: MissingMethod;
  kind: MissingKind;
  walletType: MissingWalletType | null;
  proofUrl: string;
  createdAt: string; // ISO
  // Countdown (migration 0070): length, time already paused, and when the
  // current pause started (null = running). See missingTimeLeft().
  windowMs: number;
  pausedMs: number;
  pausedSince: string | null; // ISO
  answer: {
    status: MissingAnswerStatus;
    reason: string;
    correctReference: string;
    remark: string;
    answeredAt: string; // ISO
    answeredBy: string; // username of the account that answered ('' if unknown)
  } | null;
};
