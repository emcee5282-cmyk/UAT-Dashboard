// Plain table → Excel in the Stagnant Balances template (styling helpers from
// stagnantBalanceExport.ts): Calibri 10, navy #1F4E78 bold header, thin
// #BFBFBF borders, #,##0 numbers, centred cells, header row frozen. No TOTAL
// row. Used by Staff → Missing and Staff → Tickets, which pass exactly the
// rows their current filters show. Load with a dynamic import so exceljs
// never weighs on the page.
import ExcelJS from 'exceljs';
import { saveBlob } from './saveBlob';
import { NAVY, WHITE, styleShopRow, styleUniformRow } from './stagnantBalanceExport';

export type StaffTableColumn = {
  header: string;
  width: number;
  numeric?: boolean; // #,##0
  bold?: boolean; // the row's "name" column, like Stagnant's Leader
  left?: boolean; // free text / links read better left-aligned
};

export type StaffTableExport = {
  sheet: string;
  filename: string; // without .xlsx
  columns: StaffTableColumn[];
  rows: (string | number | null)[][];
};

export function buildStaffTableWorkbook(x: StaffTableExport): ExcelJS.Workbook {
  const workbook = new ExcelJS.Workbook();
  const ws = workbook.addWorksheet(x.sheet.slice(0, 31), { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = x.columns.map((c) => ({ width: c.width }));
  styleUniformRow(ws.addRow(x.columns.map((c) => c.header)), { bold: true, color: WHITE, fill: NAVY, numericCols: [] });

  const numericCols = x.columns.flatMap((c, i) => (c.numeric ? [i + 1] : []));
  const boldCol = x.columns.findIndex((c) => c.bold) + 1; // 0 = none
  const leftCols = x.columns.flatMap((c, i) => (c.left ? [i + 1] : []));
  for (const r of x.rows) {
    const row = ws.addRow(r);
    styleShopRow(row, boldCol, numericCols);
    // Never wrapped (every row one line). Text longer than its column gets
    // 'fill', which clips it at the cell edge instead of spilling into the
    // blank cells beside it; the full text (e.g. the whole link) stays in the
    // cell. Shorter text stays plain left ('fill' would repeat it).
    for (const col of leftCols) {
      const cell = row.getCell(col);
      const long = String(cell.value ?? '').length > x.columns[col - 1].width;
      cell.alignment = { horizontal: long ? 'fill' : 'left', vertical: 'middle', wrapText: false };
    }
  }
  return workbook;
}

// "<base>_2026-12-19_1530.xlsx", time in Bangladesh (GMT+6) like the other exports.
export function staffExportFilename(base: string, date: Date = new Date()): string {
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
  return `${base.replace(/[^\w-]+/g, '_')}_${get('year')}-${get('month')}-${get('day')}_${get('hour')}${get('minute')}.xlsx`;
}

export async function downloadStaffTableExport(x: StaffTableExport): Promise<void> {
  const buffer = await buildStaffTableWorkbook(x).xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  await saveBlob(blob, staffExportFilename(x.filename));
}
