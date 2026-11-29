// Send Money Balance tab > Upload > "Manage Accounts" — reads the
// Account-Ebanking export (merchant CPS_G3): "Account Name" + "Min DP Amount
// Limit" per account. Runs in the browser for the preview; the server only
// receives the resulting { name, minDp } list (and re-checks its shape).
//
// Rules (per instruction):
//   - Min DP blank or "N/A" -> 300; otherwise the file's figure ("5,000" -> 5000).
//   - An account name listed twice (an Active + a Disable'd account) keeps the
//     Active row's value; if neither/both are Active, the first row wins.
//   - Only Send Money accounts ("...PS<n>-...") are read; anything else
//     (e.g. "N-M1BD-..." bundle accounts, or a Cashout file) is left out.

export const DEFAULT_MIN_DP = 300;

export type AccountMinDp = { name: string; minDp: number };

export type ParsedAccountMinDp = {
  accounts: AccountMinDp[];
  // Rows in the file whose Account Name isn't a Send Money account.
  skippedCount: number;
  // Rows whose Min DP was blank / N/A (stored as 300).
  defaultedCount: number;
  // Rows whose Min DP couldn't be read as a number (row number + raw value).
  invalid: { row: number; name: string; value: string }[];
};

const norm = (h: unknown) => String(h ?? '').trim().toLowerCase();

export function isSendMoneyAccountName(name: string): boolean {
  return /[A-Z0-9]PS\d*-/i.test(name);
}

// Blank / "N/A" -> 300. Returns null for anything that isn't a number.
export function parseMinDpCell(cell: unknown): number | null {
  if (typeof cell === 'number') return Number.isFinite(cell) && cell >= 0 ? cell : null;
  const s = String(cell ?? '').trim();
  if (s === '' || /^n\s*\/?\s*a$/i.test(s) || s === '-') return DEFAULT_MIN_DP;
  const n = Number(s.replace(/,/g, ''));
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export function parseAccountMinDp(headerRow: unknown[], dataRows: unknown[][]): ParsedAccountMinDp {
  const nameCol = headerRow.findIndex((h) => norm(h) === 'account name');
  const minCol = headerRow.findIndex((h) => norm(h) === 'min dp amount limit');
  const statusCol = headerRow.findIndex((h) => norm(h) === 'status');
  const missing = [[nameCol, 'Account Name'], [minCol, 'Min DP Amount Limit']].filter(([i]) => i === -1).map(([, l]) => l);
  if (missing.length > 0) {
    throw new Error(`This doesn't look like the Account-Ebanking export — missing column(s): ${missing.join(', ')}.`);
  }

  const byName = new Map<string, { minDp: number; active: boolean }>();
  let skippedCount = 0;
  let defaultedCount = 0;
  const invalid: ParsedAccountMinDp['invalid'] = [];

  dataRows.forEach((row, i) => {
    const name = String(row[nameCol] ?? '').trim();
    if (!name) return;
    if (!isSendMoneyAccountName(name)) { skippedCount++; return; }
    const minDp = parseMinDpCell(row[minCol]);
    if (minDp === null) { invalid.push({ row: i + 2, name, value: String(row[minCol] ?? '') }); return; }
    const raw = String(row[minCol] ?? '').trim();
    if (raw === '' || /^n\s*\/?\s*a$/i.test(raw) || raw === '-') defaultedCount++;
    const active = statusCol !== -1 && norm(row[statusCol]) === 'active';
    const existing = byName.get(name);
    if (!existing || (active && !existing.active)) byName.set(name, { minDp, active });
  });

  return {
    accounts: Array.from(byName.entries()).map(([name, v]) => ({ name, minDp: v.minDp })),
    skippedCount,
    defaultedCount,
    invalid,
  };
}
