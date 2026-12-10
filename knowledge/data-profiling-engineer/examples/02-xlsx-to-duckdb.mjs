// Example 2: Excel workbook -> SheetJS -> CSV text -> DuckDB, with a sheet picker and title-row detection.
// Run: node knowledge/_harness/run-browser.cjs knowledge/data-profiling-engineer/examples/02-xlsx-to-duckdb.mjs
// What good looks like: list sheet names cheaply first (bookSheets), parse only the chosen sheet (sheets, dense),
// detect the real header row instead of assuming row 1, and hand DuckDB plain CSV (DuckDB cannot read .xlsx).
import * as XLSX from 'xlsx';

// Build a realistic messy export in memory (in the app this is the user's File's ArrayBuffer).
function makeFixture() {
  const wb = XLSX.utils.book_new();
  const notes = XLSX.utils.aoa_to_sheet([['Read me'], ['Exported from POS']]);
  const sales = XLSX.utils.aoa_to_sheet([
    ['Báo cáo doanh thu tháng 11'],          // title row (Vietnamese)
    [],                                        // blank row
    ['Ngày', 'Chi nhánh', 'Doanh thu'],        // real header on row 3
    [new Date(Date.UTC(2026, 10, 1)), 'Hà Nội', 1200000],
    [new Date(Date.UTC(2026, 10, 2)), 'Đà Nẵng', 850000],
    [new Date(Date.UTC(2026, 10, 2)), 'Hà Nội', 640000],
  ], { cellDates: true });
  XLSX.utils.book_append_sheet(wb, notes, 'Notes');
  XLSX.utils.book_append_sheet(wb, sales, 'Sales');
  return XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
}

// Header = first row where most cells are non-empty strings and the next row has the same width.
export function detectHeaderRow(rows) {
  for (let i = 0; i < Math.min(rows.length - 1, 20); i++) {
    const r = rows[i] || [], next = rows[i + 1] || [];
    const filled = r.filter(v => v !== null && v !== undefined && String(v).trim() !== '');
    const allText = filled.every(v => typeof v === 'string');
    const nextFilled = next.filter(v => v !== null && v !== undefined && String(v).trim() !== '');
    if (filled.length >= 2 && allText && nextFilled.length >= filled.length) return i;
  }
  return 0;
}

export default async function ({ db }) {
  const bytes = makeFixture();
  const names = XLSX.read(bytes, { bookSheets: true }).SheetNames;          // cheap: names only
  const chosen = names.find(n => n === 'Sales');                             // UI: sheet picker
  const wb = XLSX.read(bytes, { dense: true, cellDates: true, sheets: chosen });
  const ws = wb.Sheets[chosen];
  // Keep blank rows so the index maps 1:1 to sheet rows inside !ref.
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, blankrows: true, defval: null, raw: true });
  const headerRow = detectHeaderRow(rows);
  // Slice from the header row into a fresh sheet, then CSV it. (`sheet_to_csv`'s `range` option was
  // ignored in xlsx@0.18.5 when tried here, so slicing the array of rows is the portable way.)
  const body = rows.slice(headerRow).filter(r => r.some(v => v !== null && String(v).trim() !== ''));
  const csv = XLSX.utils.sheet_to_csv(XLSX.utils.aoa_to_sheet(body, { cellDates: true, dateNF: 'yyyy-mm-dd' }),
                                      { blankrows: false, dateNF: 'yyyy-mm-dd' });

  await db.registerFileText('sales.csv', csv);
  const conn = await db.connect();
  try {
    await conn.query(`CREATE TABLE sales AS SELECT * FROM read_csv('sales.csv', header = true)`);
    const types = (await conn.query(`DESCRIBE sales`)).toArray().map(r => [r.column_name, r.column_type]);
    const total = (await conn.query(`SELECT sum("Doanh thu")::BIGINT AS t, count(*)::INT AS n FROM sales`)).toArray()[0].toJSON();
    const pass = names.join() === 'Notes,Sales' && headerRow === 2 && total.n === 3 && Number(total.t) === 2690000
      && types.find(t => t[0] === 'Ngày')?.[1] === 'DATE';
    return { pass, sheetNames: names, headerRow: headerRow, csvPreview: csv.split('\n').slice(0, 2), types, total: { n: total.n, t: Number(total.t) } };
  } finally { await conn.close(); }
}
