import { WALLET_CODES } from '@/app/lib/agentReport';

// Agent Report display helpers, shared by the main table and the Leader
// Ledger pop-up.
export const DASH = '−';
export const EMPTY_DAYS_TEXT = 'No daily entries yet. They will appear once DP / WD data is uploaded.';

// 2 decimals, like the Balance tab (100,000.11). Negatives in parentheses —
// (67,467.50). Zero → "−", same as the Balance tab.
export function money(value: number | null | undefined): { text: string; cls: string } {
  if (value === null || value === undefined) return { text: DASH, cls: 'ar-dash' };
  const abs = Math.abs(value);
  if (abs < 0.005) return { text: DASH, cls: 'ar-dash' };
  const text = abs.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return value < 0 ? { text: `(${text})`, cls: 'ar-neg' } : { text, cls: '' };
}

// ISO yyyy-mm-dd → M/D/YYYY, like the ops Excel.
export function displayDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  return `${m}/${d}/${y}`;
}

// Balance columns are running balances: a real 0 shows "0.00", not "−"
// (null — no data — still shows "−").
export function moneyBalance(value: number | null | undefined): { text: string; cls: string } {
  if (value !== null && value !== undefined && Math.abs(value) < 0.005) return { text: '0.00', cls: '' };
  return money(value);
}

// Display-only split of a raw account name into shop code + wallet, same
// segment rule as shopBaseName (agentReport.ts):
//   N-B3AG-J3-DIAMOND004-BK → DIAMOND004 + BK   DIAMOND001BK → DIAMOND001 + BK
//   DREAM016E → DREAM016E (sub-shop letter kept, no wallet)
// Unparseable → the raw name as the code, no wallet, parsed: false.
export function parseAccount(raw: string): { code: string; wallet: string | null; parsed: boolean } {
  const name = raw.trim().toUpperCase();
  const segs = name.split('-');
  for (let i = segs.length - 1; i >= 0; i--) {
    const m = /^([A-Z]+\d+)([A-Z]{0,2})$/.exec(segs[i]);
    if (!m) continue;
    if (m[2] && WALLET_CODES.has(m[2])) return { code: m[1], wallet: m[2], parsed: true };
    const next = segs[i + 1];
    return { code: segs[i], wallet: next && WALLET_CODES.has(next) ? next : null, parsed: true };
  }
  return { code: name, wallet: null, parsed: false };
}
