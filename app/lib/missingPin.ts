// Agent app → Missing PIN: rules shared by the PIN API routes and the page
// (client-safe, no imports). The server is the authority on every rule.

export const MISSING_PIN_LENGTH = 6;
// Wrong PINs allowed before the first lock.
export const MISSING_PIN_MAX_TRIES = 5;
// Lock length grows by this much each time: 3, 6, 9, 12 … minutes.
export const MISSING_PIN_LOCK_STEP_MS = 3 * 60 * 1000;

export const isPinShape = (v: unknown): v is string => typeof v === 'string' && /^\d{6}$/.test(v);

// Too easy: one digit six times (000000 … 999999) or a straight run inside
// 0123456789 / 9876543210 (123456, 234567, 654321 …).
export function isWeakPin(v: string): boolean {
  return /^(\d)\1{5}$/.test(v) || '0123456789'.includes(v) || '9876543210'.includes(v);
}

// GET /api/leader/missing-pin/status
export type MissingPinStatus = {
  hasPin: boolean;
  unlocked: boolean;
  triesLeft: number; // 0 once a lock has happened (the next wrong PIN locks again)
  lockCount: number; // > 0 → show the Telegram hint
  lockedUntil: string | null; // ISO, only while locked
  now: string; // server time, for the countdown
};

// Body of every 403 from a Missing data route before the PIN is entered.
export const PIN_REQUIRED = 'pin_required';
