// The only file that imports SheetJS (`xlsx` 0.18.5 for development; the release must vendor 0.20.x, build contract §7).
// Excel goes through Mise's own typed-cell writer, not `sheet_to_csv`, so DuckDB and Power Query's `Excel.Workbook`
// see the same cells (docs/02 "Excel files: the SheetJS export contract"). Runs in the worker, on the user's file only.
import * as XLSX from 'xlsx';
import { EngineError } from '../errors.ts';
import { detectHeaderRow, uniqueHeaders } from './header.ts';

type Cell = { t?: string; v?: unknown; z?: string } | undefined;

interface SheetData {
  /** Rows of cell objects, from the first used row. */
  rows: Cell[][];
  date1904: boolean;
}

const READ_OPTS = {
  type: 'array' as const,
  dense: true,
  cellDates: false,
  cellNF: true,
  cellText: false,
  cellFormula: false,
  cellStyles: false,
};

function wrapReadError(e: unknown): never {
  const msg = e instanceof Error ? e.message : String(e);
  if (/password|encrypt/i.test(msg))
    throw new EngineError('UNSUPPORTED_FILE', 'Password-protected files are not supported.', null);
  throw new EngineError('PARSE_FAILED', 'This does not look like a readable Excel workbook.', null);
}

/** A workbook is a ZIP (`PK\x03\x04`, .xlsx) or an OLE2 file (`D0 CF 11 E0`, .xls). SheetJS would read anything as text. */
export function looksLikeWorkbook(b: Uint8Array): boolean {
  const zip = b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;
  const ole = b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0;
  return zip || ole;
}

function requireWorkbook(bytes: Uint8Array): void {
  if (!looksLikeWorkbook(bytes)) throw new EngineError('UNSUPPORTED_FILE', 'This is not an Excel workbook (.xlsx or .xls).', null);
}

/** Sheet names only (fast: nothing else is parsed). */
export function listSheets(bytes: Uint8Array): string[] {
  requireWorkbook(bytes);
  try {
    return XLSX.read(bytes, { type: 'array', bookSheets: true }).SheetNames;
  } catch (e) {
    return wrapReadError(e);
  }
}

/** Dense sheets are `ws['!data']` in 0.20 and the sheet itself (an array) in 0.18.5; accept both. */
function denseRows(ws: unknown): Cell[][] {
  const w = ws as Record<string, unknown> & Cell[][];
  const data = (w['!data'] as Cell[][] | undefined) ?? (Array.isArray(w) ? w : undefined);
  if (!data) return [];
  const ref = w['!ref'] as string | undefined;
  if (!ref) return [];
  const r = XLSX.utils.decode_range(ref);
  const rows: Cell[][] = [];
  for (let R = r.s.r; R <= r.e.r; R++) {
    const src = data[R];
    const row: Cell[] = [];
    for (let C = r.s.c; C <= r.e.c; C++) row.push(src ? src[C] : undefined);
    rows.push(row);
  }
  return rows;
}

function readSheet(bytes: Uint8Array, sheet: string | null, sheetRows: number): { name: string; data: SheetData } {
  requireWorkbook(bytes);
  let wb: XLSX.WorkBook;
  try {
    const names = sheet === null ? null : [sheet];
    wb = XLSX.read(bytes, { ...READ_OPTS, ...(names ? { sheets: names } : {}), ...(sheetRows > 0 ? { sheetRows } : {}) });
  } catch (e) {
    return wrapReadError(e);
  }
  const name = sheet ?? wb.SheetNames[0];
  if (name === undefined || !wb.Sheets[name])
    throw new EngineError('UNSUPPORTED_FILE', 'The workbook has no such sheet.', null);
  return {
    name,
    data: { rows: denseRows(wb.Sheets[name]), date1904: Boolean(wb.Workbook?.WBProps?.date1904) },
  };
}

const pad = (n: number, w = 2) => String(Math.trunc(n)).padStart(w, '0');

/** The shortest digits that round-trip the double, never an exponent; `-0` is `0` (docs/02 table). */
export function plainNumber(n: number): string {
  if (Object.is(n, -0) || n === 0) return '0';
  const s = String(n);
  if (!/e/i.test(s)) return s;
  const m = /^(-?)(\d)(?:\.(\d+))?e([+-]\d+)$/i.exec(s);
  if (!m) return s;
  const digits = (m[2] as string) + (m[3] ?? '');
  const point = 1 + Number(m[4]);
  const body =
    point <= 0
      ? '0.' + '0'.repeat(-point) + digits
      : point >= digits.length
        ? digits + '0'.repeat(point - digits.length)
        : digits.slice(0, point) + '.' + digits.slice(point);
  return (m[1] as string) + body;
}

/** One cell to its text, or null for empty, error and formula-without-value cells. Counts error cells. */
export function cellText(cell: Cell, date1904: boolean, stats: { errors: number }): string | null {
  if (!cell || cell.v === undefined || cell.v === null) return null;
  switch (cell.t) {
    case 's':
      return cell.v === '' ? null : String(cell.v);
    case 'n': {
      const v = Number(cell.v);
      if (!Number.isFinite(v)) return null;
      if (cell.z && XLSX.SSF.is_date(cell.z)) {
        const d = XLSX.SSF.parse_date_code(v, { date1904 });
        if (!d) return plainNumber(v);
        const day = `${pad(d.y, 4)}-${pad(d.m)}-${pad(d.d)}`;
        return d.H || d.M || Math.round(d.S) ? `${day} ${pad(d.H)}:${pad(d.M)}:${pad(Math.round(d.S))}` : day;
      }
      return plainNumber(v);
    }
    case 'b':
      return cell.v ? 'true' : 'false';
    case 'e':
      stats.errors++;
      return null;
    default:
      return cell.v === '' ? null : String(cell.v);
  }
}

const quote = (s: string | null) => (s === null ? '' : '"' + s.replaceAll('"', '""') + '"');

export interface SheetCsv {
  /** UTF-8 CSV bytes: the header row, then every row below it. Every non-NULL field is quoted. */
  bytes: Uint8Array;
  names: string[];
  /** Header names made unique from a blank or repeated cell. */
  header_problems: string[];
  rows: number;
  error_cells: number;
}

export interface SheetInfo {
  sheets: string[];
  sheet: string;
  header_row: number;
}

/** Sheet names, the sheet that will be read and the detected header row (first 60 rows only). */
export function inspectWorkbook(bytes: Uint8Array): SheetInfo {
  const sheets = listSheets(bytes);
  if (sheets.length === 0) throw new EngineError('UNSUPPORTED_FILE', 'The workbook has no sheets.', null);
  const first = sheets[0] as string;
  const { data } = readSheet(bytes, first, 60);
  const stats = { errors: 0 };
  const text = data.rows.map((r) => r.map((c) => cellText(c, data.date1904, stats)));
  return { sheets, sheet: first, header_row: detectHeaderRow(text) };
}

/** Read one sheet and write it as CSV from the cell types (docs/02 CSV rules). `sampleRows` keeps the first N data rows. */
export function sheetToCsv(
  bytes: Uint8Array,
  sheet: string | null,
  headerRow: number,
  sampleRows: number | null,
): SheetCsv {
  const { data } = readSheet(bytes, sheet, sampleRows === null ? 0 : headerRow + sampleRows);
  const stats = { errors: 0 };
  const grid: (string | null)[][] = data.rows.slice(headerRow - 1).map((r) => r.map((c) => cellText(c, data.date1904, stats)));
  // Trailing rows and columns that are completely empty (formatted-empty cells) are not data.
  while (grid.length > 0 && (grid[grid.length - 1] as (string | null)[]).every((c) => c === null)) grid.pop();
  if (grid.length === 0) throw new EngineError('PARSE_FAILED', 'The sheet is empty below the header row.', null);
  let width = Math.max(...grid.map((r) => r.length));
  while (width > 1 && grid.every((r) => (r[width - 1] ?? null) === null)) width--;
  const { names, problems } = uniqueHeaders((grid[0] as (string | null)[]).slice(0, width).concat(Array(Math.max(0, width - (grid[0] as unknown[]).length)).fill(null)));
  const lines: string[] = [names.map((n) => quote(n)).join(',')];
  for (let i = 1; i < grid.length; i++) {
    const r = grid[i] as (string | null)[];
    const out: string[] = [];
    for (let c = 0; c < width; c++) out.push(quote(r[c] ?? null));
    lines.push(out.join(','));
  }
  return {
    bytes: new TextEncoder().encode(lines.join('\n') + '\n'),
    names,
    header_problems: problems,
    rows: grid.length - 1,
    error_cells: stats.errors,
  };
}
