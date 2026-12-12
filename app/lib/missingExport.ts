// Excel export for the agent app's Missing tab — same template as the Balance
// tab export (leaderBalanceExport.ts) and the Stagnant Balances export, whose
// styling helpers are reused: Calibri 10, navy #1F4E78 header and TOTAL rows,
// thin #BFBFBF borders, #,##0 numbers, header row frozen, one sheet per line.
//
// Exports what the tab shows (tab + Method/Status filter + search, every
// matching case — not only the ones scrolled into view), in on-screen order.
// "Remaining Time" is filled for pending cases only, as of the export moment.
// Loaded on demand (dynamic import) so exceljs never weighs on the app.
import ExcelJS from 'exceljs';
import { saveBlob } from './saveBlob';
import { NAVY, WHITE, styleShopRow, styleUniformRow } from './stagnantBalanceExport';

export type MissingExportRow = {
  shop: string;
  reference: string;
  amount: number;
  product: 'cashout' | 'sendmoney';
  type: string; // Missing | Video Case
  wallet: string; // Nagad | bKash | Rocket | Upay ('' = not given, old case)
  status: string; // Pending | No Response | Received | Not Received
  remaining: string; // h:mm:ss for pending, '' otherwise
  created: string; // BDT
  expired: string; // BDT, created + 2 hrs
  answered: string; // BDT, '' if not answered
  answeredBy: string; // username of the account that answered, '' if not answered
  reason: string;
  correctReference: string;
  remark: string;
  proofLink: string;
};

const HEADERS = ['No.', 'Shop Name', 'Reference', 'Amount', 'Method', 'Wallet Type', 'Type', 'Created (BDT)', 'Expired (BDT)', 'Answered (BDT)', 'Answered By', 'Status', 'Remaining Time', 'Reason', 'Correct Reference', 'Remark', 'Slip Proof Link'];
const WIDTHS = [8, 30, 16, 14, 14, 14, 14, 20, 20, 20, 20, 16, 16, 24, 18, 30, 44];
const NUMERIC_COLS = [4];
const SHOP_COL = 2;
const DASH = '−';

function buildSheet(workbook: ExcelJS.Workbook, name: string, rows: MissingExportRow[]) {
  const ws = workbook.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = WIDTHS.map((width) => ({ width }));
  styleUniformRow(ws.addRow(HEADERS), { bold: true, color: WHITE, fill: NAVY, numericCols: [] });

  let total = 0;
  rows.forEach((r, i) => {
    total += r.amount;
    styleShopRow(
      ws.addRow([
        i + 1,
        r.shop,
        r.reference,
        r.amount,
        r.product === 'cashout' ? 'Cashout' : 'Send Money',
        r.wallet || DASH,
        r.type,
        r.created,
        r.expired,
        r.answered || DASH,
        r.answeredBy || DASH,
        r.status,
        r.remaining || DASH,
        r.reason || DASH,
        r.correctReference || DASH,
        r.remark || DASH,
        r.proofLink || DASH,
      ]),
      SHOP_COL,
      NUMERIC_COLS
    );
  });

  // '' (not null) after Amount so the navy band spans every column.
  const totalRow = ['TOTAL', `${rows.length} ${rows.length === 1 ? 'case' : 'cases'}`, '', total, ...Array(HEADERS.length - 4).fill('')];
  styleUniformRow(ws.addRow(totalRow), {
    bold: true,
    color: WHITE,
    fill: NAVY,
    numericCols: NUMERIC_COLS,
  });
}

export function buildMissingWorkbook(rows: MissingExportRow[], lines: ('cashout' | 'sendmoney')[]): ExcelJS.Workbook {
  const workbook = new ExcelJS.Workbook();
  if (lines.includes('cashout')) buildSheet(workbook, 'Cashout', rows.filter((r) => r.product === 'cashout'));
  if (lines.includes('sendmoney')) buildSheet(workbook, 'Send Money', rows.filter((r) => r.product === 'sendmoney'));
  return workbook;
}

// Asia/Dhaka, like the Balance export. tabName e.g. "Video Case" → Missing_Video_Case_2026-12-08_1530.xlsx
export function missingExportFilename(tabName: string, date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Dhaka',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '00';
  return `Missing_${tabName.replace(/\s+/g, '_')}_${get('year')}-${get('month')}-${get('day')}_${get('hour')}${get('minute')}.xlsx`;
}

export async function downloadMissingExport(rows: MissingExportRow[], lines: ('cashout' | 'sendmoney')[], tabName: string): Promise<void> {
  const buffer = await buildMissingWorkbook(rows, lines).xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  await saveBlob(blob, missingExportFilename(tabName));
}
