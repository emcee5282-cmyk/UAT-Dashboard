// Excel export for Staff → Missing → Leader Performance — the Stagnant
// Balances template (styling helpers reused from stagnantBalanceExport.ts):
// Calibri 10, navy #1F4E78 header + TOTAL rows, grey bold leader rows with
// their shops (month) or months (Overall) listed under them, thin #BFBFBF
// borders, #,##0 counts, header row frozen. Rows come from
// leaderPerformanceExport() (app/lib/leaderPerformance.ts) = the current view.
// Loaded on demand (dynamic import) so exceljs never weighs on the page.
import ExcelJS from 'exceljs';
import { saveBlob } from './saveBlob';
import { BLACK, GRAY, NAVY, WHITE, styleShopRow, styleUniformRow } from './stagnantBalanceExport';
import { fmtScore, pendingOf, totalOf, type CaseCounts, type ExportLine, type LeaderPerformanceExport } from './leaderPerformance';

const COUNT_HEADERS = ['Missing', 'Video Case', 'Received', 'Not Received', 'No Response', 'Total', 'Pending'];
const NUMERIC_COLS = [3, 4, 5, 6, 7, 8, 9];
const SCORE_COL = 10;
const LEADER_COL = 1;
const CHILD_COL = 2;

const counts = (c: CaseCounts) => [c.missing, c.video, c.received, c.notReceived, c.noResponse, totalOf(c), pendingOf(c)];
const tail = (l: ExportLine) => [l.score == null ? null : Number(fmtScore(l.score)), l.grade];

export async function buildLeaderPerformanceWorkbook(x: LeaderPerformanceExport): Promise<ExcelJS.Workbook> {
  const workbook = new ExcelJS.Workbook();
  const ws = workbook.addWorksheet(x.title.slice(0, 31), { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = [20, 28, 12, 12, 12, 14, 14, 12, 12, 12, 14].map((width) => ({ width }));

  styleUniformRow(ws.addRow(['Leader', x.childHeader, ...COUNT_HEADERS, 'Score', 'Status']), { bold: true, color: WHITE, fill: NAVY, numericCols: [] });

  for (const s of x.sections) {
    const leaderRow = ws.addRow([s.leader, null, ...counts(s.row.counts), ...tail(s.row)]);
    styleUniformRow(leaderRow, { bold: true, color: BLACK, fill: GRAY, numericCols: NUMERIC_COLS });
    leaderRow.getCell(SCORE_COL).numFmt = '0.00';
    for (const child of s.children) {
      const row = ws.addRow([s.leader, child.label, ...counts(child.counts), ...tail(child)]);
      styleShopRow(row, LEADER_COL, NUMERIC_COLS);
      row.getCell(CHILD_COL).alignment = { horizontal: 'left', vertical: 'middle' }; // shop / month name reads left
      row.getCell(SCORE_COL).numFmt = '0.00';
    }
  }

  styleUniformRow(ws.addRow(['TOTAL', null, ...counts(x.total), null, null]), { bold: true, color: WHITE, fill: NAVY, numericCols: NUMERIC_COLS });
  return workbook;
}

export async function downloadLeaderPerformanceExport(x: LeaderPerformanceExport): Promise<void> {
  const workbook = await buildLeaderPerformanceWorkbook(x);
  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  await saveBlob(blob, `Leader_Performance_${x.title.replace(/\s+/g, '_')}.xlsx`);
}
