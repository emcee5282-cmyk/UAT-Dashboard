// "Adding new account" with 6+ shops: the template the leader downloads,
// fills in and uploads (agent app → New ticket). One module for both sides:
// the browser builds the template and pre-checks an upload, the server
// re-checks the same bytes before accepting the ticket (never trusts the
// client) — so the rule is identical everywhere.
//
// Rule: only the HEADER must be intact — row 1, columns A–F, exactly
//   SHOP NAME | TYPE | EWALLET | ACCOUNT NUMBER | PIN | SDP AMOUNT
// (case and extra spaces ignored). Whatever is under it is accepted as is.
// TYPE: AGENT = Cashout, PERSONAL = Send Money (not enforced — data is free).
// The template's own sample row (SHOP001 / 09123123132) and blank rows are
// not counted as shops. .xlsx: every sheet with something in A–F must have
// the header (extra info cells right of F are ignored). .csv: first line.
import ExcelJS from 'exceljs';
import { NAVY, WHITE, styleShopRow, styleUniformRow } from './stagnantBalanceExport';

export const NEW_ACCOUNT_HEADERS = ['SHOP NAME', 'TYPE', 'EWALLET', 'ACCOUNT NUMBER', 'PIN', 'SDP AMOUNT'] as const;
export const NEW_ACCOUNT_TEMPLATE_FROM = 6; // shops: template required from here
export const NEW_ACCOUNT_FILE_MAX_BYTES = 2 * 1024 * 1024;

const SAMPLE_SHOP = 'SHOP001';
const SAMPLE_ACCOUNT = '09123123132';
const RED = 'FFC00000';
const MUTED = 'FF595959';

/* ------------------------------------------------------------------ template */

export type TemplateInfo = { dailyLimit: string; duration: string };

function addSheet(wb: ExcelJS.Workbook, name: string, type: 'AGENT' | 'PERSONAL', sampleSdp: number, info: TemplateInfo, lineLabel: string) {
  const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = [20, 14, 14, 20, 10, 16, 18, 3, 16, 26].map((width) => ({ width }));
  // Account number and PIN as text, so leading zeros survive typing.
  ws.getColumn(4).numFmt = '@';
  ws.getColumn(5).numFmt = '@';
  ws.getColumn(6).numFmt = '#,##0.00';

  const header = ws.getRow(1);
  header.values = [...NEW_ACCOUNT_HEADERS];
  styleUniformRow(header, { bold: true, color: WHITE, fill: NAVY, numericCols: [] });

  const sample = ws.getRow(2);
  sample.values = [SAMPLE_SHOP, type, 'BKASH', SAMPLE_ACCOUNT, '12345', sampleSdp];
  styleShopRow(sample, 0, []);
  sample.getCell(6).numFmt = '#,##0.00';
  const note = sample.getCell(7);
  note.value = '**example format';
  note.font = { name: 'Calibri', size: 10, italic: true, color: { argb: RED } };

  // Already filled in from the ticket form (right of the table — not part of
  // the header check).
  const infoRows: [string, string][] = [
    ['Line', lineLabel],
    ['Daily limit', info.dailyLimit],
    ['Limit duration', info.duration],
  ];
  infoRows.forEach(([k, v], i) => {
    const r = ws.getRow(i + 1);
    r.getCell(9).value = k;
    r.getCell(9).font = { name: 'Calibri', size: 10, bold: true, color: { argb: MUTED } };
    r.getCell(10).value = v;
    r.getCell(10).font = { name: 'Calibri', size: 10, color: { argb: 'FF000000' } };
  });
}

export function buildNewAccountTemplate(info: TemplateInfo): ExcelJS.Workbook {
  const wb = new ExcelJS.Workbook();
  addSheet(wb, 'Cashout', 'AGENT', 50000, info, 'Cashout (TYPE = AGENT)');
  addSheet(wb, 'Send Money', 'PERSONAL', 10000, info, 'Send Money (TYPE = PERSONAL)');
  return wb;
}

// One file name everywhere — the template the leader downloads AND the
// uploaded file staff download: "<Leader>_newshop_<Mon>_<DD>.<ext>"
// (e.g. Javed_newshop_Dec_03.xlsx). Leader group name title-cased
// ("JAVED" → "Javed", "AFF JAR" → "Aff_Jar"), date in Manila business time.
function leaderPart(name: string | null | undefined): string {
  const words = (name ?? '').trim().split(/[^A-Za-z0-9]+/).filter(Boolean);
  return words.length ? words.map((w) => w[0].toUpperCase() + w.slice(1).toLowerCase()).join('_') : 'Leader';
}

export function newShopFileName(leaderName: string | null | undefined, at: Date = new Date(), originalName = '.xlsx'): string {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Manila', month: 'short', day: '2-digit' }).formatToParts(at);
  const mon = parts.find((p) => p.type === 'month')?.value ?? 'Jan';
  const dd = parts.find((p) => p.type === 'day')?.value ?? '01';
  const ext = originalName.toLowerCase().endsWith('.csv') ? 'csv' : 'xlsx';
  return `${leaderPart(leaderName)}_newshop_${mon}_${dd}.${ext}`;
}

export async function downloadNewAccountTemplate(info: TemplateInfo, leaderName: string | null | undefined): Promise<void> {
  const buffer = await buildNewAccountTemplate(info).xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = newShopFileName(leaderName);
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* -------------------------------------------------------------------- check */

export type FileCheck =
  | { ok: true; rows: number; kind: 'xlsx' | 'csv'; entries: AccountEntry[] }
  | { ok: false; reason: 'type' | 'size' | 'unreadable' | 'header' | 'empty'; sheet?: string };

const norm = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim().toUpperCase();
const headerOk = (cells: unknown[]) => NEW_ACCOUNT_HEADERS.every((h, i) => norm(cells[i]) === h);
const isSample = (cells: unknown[]) =>
  norm(cells[0]) === SAMPLE_SHOP && String(cells[3] ?? '').replace(/\D/g, '').replace(/^0+/, '') === SAMPLE_ACCOUNT.replace(/^0+/, '');
const isBlank = (cells: unknown[]) => cells.slice(0, 6).every((c) => String(c ?? '').trim() === '');

// One shop row of an uploaded file, for the ticket's "submitted data" note —
// deliberately WITHOUT the PIN (and without EWALLET / SDP AMOUNT): it stays
// in the thread after the file itself is wiped, so it must hold nothing
// secret. Values are trimmed as typed; data is free.
export type AccountEntry = { shop: string; number: string; type: string };
const toEntry = (cells: unknown[]): AccountEntry => ({
  shop: String(cells[0] ?? '').trim(),
  number: String(cells[3] ?? '').trim(),
  type: String(cells[1] ?? '').trim(),
});

// AGENT = Cashout, PERSONAL = Send Money (shown alongside what was typed).
function typeLabel(type: string): string {
  const t = type.toUpperCase();
  return t === 'AGENT' ? 'AGENT (Cashout)' : t === 'PERSONAL' ? 'PERSONAL (Send Money)' : type || '−';
}

// Ticket thread record of an "Adding new account" upload (system note,
// kind 'submitted_data').
export function formatSubmittedAccounts(entries: AccountEntry[]): string {
  const lines = entries.map((e, i) => `${i + 1}. Shop name: ${e.shop || '−'}, Shop Number: ${e.number || '−'}, Type: ${typeLabel(e.type)}`);
  return [`Submitted shop details (${entries.length} ${entries.length === 1 ? 'shop' : 'shops'}) · PIN not included`, ...lines].join('\n');
}

// Same record for a Shop replacement (shops picked from the leader's list).
export function formatSubmittedReplacement(reason: string | null, shops: { code: string; line: 'cashout' | 'sendmoney' | null }[]): string {
  const head = `Submitted shops for replacement (${shops.length})${reason ? ` · Reason: ${reason}` : ''}`;
  const lines = shops.map((s, i) => `${i + 1}. Shop name: ${s.code}, Type: ${s.line === 'cashout' ? 'Cashout' : s.line === 'sendmoney' ? 'Send Money' : '−'}`);
  return [head, ...lines].join('\n');
}

// English wording for a rejected file (the API's error; the app shows its
// own translated text for the same reasons).
export function newAccountFileError(c: Extract<FileCheck, { ok: false }>): string {
  switch (c.reason) {
    case 'type':
      return 'Upload an .xlsx or .csv file.';
    case 'size':
      return 'The file is too large (max 2 MB).';
    case 'unreadable':
      return 'Could not read the file. Save it as .xlsx or .csv and try again.';
    case 'empty':
      return 'The file has no shops under the header.';
    case 'header':
      return `The header doesn't match the template${c.sheet ? ` (sheet "${c.sheet}")` : ''}. Row 1 must be: ${NEW_ACCOUNT_HEADERS.join(', ')}.`;
  }
}

export function fileKind(name: string): 'xlsx' | 'csv' | null {
  const n = name.toLowerCase();
  return n.endsWith('.xlsx') ? 'xlsx' : n.endsWith('.csv') ? 'csv' : null;
}

// Minimal CSV: quotes, doubled quotes, CRLF; comma (or semicolon when the
// header line has no comma).
function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, '');
  const firstLine = src.split(/\r?\n/, 1)[0] ?? '';
  const sep = !firstLine.includes(',') && firstLine.includes(';') ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

export async function checkNewAccountFile(name: string, bytes: Uint8Array): Promise<FileCheck> {
  const kind = fileKind(name);
  if (!kind) return { ok: false, reason: 'type' };
  if (bytes.byteLength > NEW_ACCOUNT_FILE_MAX_BYTES) return { ok: false, reason: 'size' };

  if (kind === 'csv') {
    const lines = parseCsv(new TextDecoder('utf-8').decode(bytes)).filter((r) => !isBlank(r));
    if (!lines.length || !headerOk(lines[0])) return { ok: false, reason: 'header' };
    const entries = lines.slice(1).filter((r) => !isSample(r)).map(toEntry);
    return entries.length ? { ok: true, rows: entries.length, kind, entries } : { ok: false, reason: 'empty' };
  }

  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  } catch {
    return { ok: false, reason: 'unreadable' };
  }
  const entries: AccountEntry[] = [];
  let sheetsWithHeader = 0;
  for (const ws of wb.worksheets) {
    const grid: string[][] = [];
    ws.eachRow({ includeEmpty: false }, (row, n) => {
      const cells = [1, 2, 3, 4, 5, 6].map((c) => row.getCell(c).text ?? '');
      grid[n - 1] = cells;
    });
    const used = grid.filter((r) => r && !isBlank(r));
    if (!used.length) continue; // empty sheet (or only notes right of F)
    if (!grid[0] || !headerOk(grid[0])) return { ok: false, reason: 'header', sheet: ws.name };
    sheetsWithHeader++;
    for (const r of grid.slice(1)) if (r && !isBlank(r) && !isSample(r)) entries.push(toEntry(r));
  }
  if (!sheetsWithHeader) return { ok: false, reason: 'header' };
  return entries.length ? { ok: true, rows: entries.length, kind, entries } : { ok: false, reason: 'empty' };
}
