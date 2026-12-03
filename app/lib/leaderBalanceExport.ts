// Excel export for the agent app's Balance tab — same look as the Stagnant
// Balances export (its styling helpers are reused, not copied): Calibri 10,
// navy #1F4E78 header and TOTAL rows, thin #BFBFBF borders, #,##0 numbers,
// header row frozen.
//
// Cashout and Send Money are separate sheets ("pages"). Exports what the tab
// shows: the caller passes the rows after its Status / search filters, in
// on-screen order (Agent WD, highest first), plus which line(s) to include —
// line chip All → both sheets, Cashout / Send Money → just that one.
// Loaded on demand (dynamic import) so exceljs never weighs on the app.
import ExcelJS from 'exceljs';
import { NAVY, WHITE, styleShopRow, styleUniformRow } from './stagnantBalanceExport';

export type BalanceExportRow = {
  agentCode: string;
  product: 'cashout' | 'sendmoney';
  status: 'active' | 'disconnected' | 'disabled';
  companyBalance: number;
  inside: number;
  agentWd: number;
};

const STATUS_LABEL: Record<BalanceExportRow['status'], string> = { active: 'Active', disconnected: 'Disconnected', disabled: 'Disabled' };
const HEADERS = ['No.', 'Shop Name', 'Status', 'Company Balance', 'Balance Inside', 'Agent WD'];
const NUMERIC_COLS = [4, 5, 6];
const SHOP_COL = 2;

function buildSheet(workbook: ExcelJS.Workbook, name: string, rows: BalanceExportRow[]) {
  const ws = workbook.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = HEADERS.map((_, i) => ({ width: i === 0 ? 8 : i === 1 ? 30 : 20 }));
  styleUniformRow(ws.addRow(HEADERS), { bold: true, color: WHITE, fill: NAVY, numericCols: [] });

  const total = { company: 0, inside: 0, wd: 0 };
  rows.forEach((r, i) => {
    total.company += r.companyBalance;
    total.inside += r.inside;
    total.wd += r.agentWd;
    // Shop name bold, like the Stagnant export's leader column.
    styleShopRow(ws.addRow([i + 1, r.agentCode, STATUS_LABEL[r.status], r.companyBalance, r.inside, r.agentWd]), SHOP_COL, NUMERIC_COLS);
  });

  styleUniformRow(ws.addRow(['TOTAL', `${rows.length} shops`, null, total.company, total.inside, total.wd]), {
    bold: true,
    color: WHITE,
    fill: NAVY,
    numericCols: NUMERIC_COLS,
  });
}

export function buildLeaderBalanceWorkbook(rows: BalanceExportRow[], lines: ('cashout' | 'sendmoney')[]): ExcelJS.Workbook {
  const workbook = new ExcelJS.Workbook();
  if (lines.includes('cashout')) buildSheet(workbook, 'Cashout', rows.filter((r) => r.product === 'cashout'));
  if (lines.includes('sendmoney')) buildSheet(workbook, 'Send Money', rows.filter((r) => r.product === 'sendmoney'));
  return workbook;
}

// Leaders work on Bangladesh time — the Balance tab shows its times in
// Asia/Dhaka too.
export function leaderBalanceExportFilename(date: Date = new Date()): string {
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
  return `Balance_${get('year')}-${get('month')}-${get('day')}_${get('hour')}${get('minute')}.xlsx`;
}

export async function downloadLeaderBalanceExport(rows: BalanceExportRow[], lines: ('cashout' | 'sendmoney')[]): Promise<void> {
  const buffer = await buildLeaderBalanceWorkbook(rows, lines).xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = leaderBalanceExportFilename();
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
