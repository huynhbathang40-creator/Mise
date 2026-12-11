// JavaScript mirror of the Power Query M that src/gen/m emits (docs/04 §5.6 check 3). Each function follows the M
// helper of the same name line by line, so a parity case can run in CI without Power BI. When a helper in
// src/gen/m/helpers.ts changes, its pinned hash in m-emitter.test.ts fails until this mirror is updated with it.
// Cells: string (text), number, boolean, Date-free ISO strings for dates are not used: a date is { date: 'YYYY-MM-DD' }.
import { TRIM_CHARS, type Recipe, type RecipeStep } from '../../../src/contracts/recipe.ts';
import { dateTokens } from '../../../src/gen/m/recipe.ts';

export type MDate = { date: string };
export type Cell = string | number | boolean | MDate | null;
export type Table = { columns: string[]; rows: Cell[][] };

const WS = new Set(TRIM_CHARS);

export function miseTrim(v: Cell): Cell {
  if (typeof v !== 'string') return v;
  const chars = [...v];
  let a = 0;
  let b = chars.length;
  while (a < b && WS.has(chars[a] as string)) a++;
  while (b > a && WS.has(chars[b - 1] as string)) b--;
  return chars.slice(a, b).join('');
}

/** CSV cells are already text; typed Excel cells are not mirrored here (no XLSX case yet). */
export const miseCellText = (v: Cell): Cell => v;

const isDigits = (t: string) => t !== '' && /^[0-9]+$/.test(t);

export function miseCanon(s: string, groupChars: string, decimalChar: string): string | null {
  const sign = s.startsWith('-') || s.startsWith('+') ? s.slice(0, 1) : '';
  const parts = s.slice(sign.length).split(decimalChar);
  const p0 = parts[0] as string;
  const groups =
    groupChars === ''
      ? [p0]
      : p0.split(
          new RegExp(
            `[${[...groupChars].map((c) => `\\u{${c.codePointAt(0)!.toString(16)}}`).join('')}]`,
            'u',
          ),
        );
  const frac = parts.length === 2 ? (parts[1] as string) : null;
  const intOk =
    groups.every(isDigits) &&
    (groups.length === 1 ||
      ((groups[0] as string).length <= 3 && groups.slice(1).every((g) => g.length === 3)));
  const ok = parts.length <= 2 && intOk && (frac === null || isDigits(frac));
  return ok
    ? (sign === '-' ? '-' : '') + groups.join('') + (frac === null ? '' : '.' + frac)
    : null;
}

export function miseExact(c: string): number {
  const neg = c.startsWith('-');
  const p = (neg ? c.slice(1) : c).split('.');
  const frac = p.length === 2 ? (p[1] as string) : '';
  const n = Number((p[0] as string) + frac) / 10 ** frac.length;
  return neg ? -n : n;
}

export const miseWholeText = (c: string) =>
  !c.includes('.') || /^0*$/.test(c.split('.')[1] as string);

function miseNumCell(v: Cell, g: string, d: string): { n: number; whole: boolean } | null {
  if (v === null) return null;
  if (typeof v === 'number') return d === ',' && v % 1 !== 0 ? null : { n: v, whole: v % 1 === 0 };
  if (typeof v === 'string') {
    const c = miseCanon(miseTrim(v) as string, g, d);
    return c === null ? null : { n: miseExact(c), whole: miseWholeText(c) };
  }
  return null;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH_NAMES = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];

function run(s: string, pos: number, chars: string): string {
  let out = '';
  for (const ch of [...s.slice(pos)]) {
    if (!chars.includes(ch)) break;
    out += ch;
  }
  return out;
}

export function miseDateWith(s: string, tokens: readonly string[]): MDate | null {
  let pos = 0;
  let d: number | null = null;
  let m: number | null = null;
  let y: number | null = null;
  for (const tok of tokens) {
    const digits = run(s, pos, '0123456789');
    const nd = digits.length;
    const word = run(s, pos, 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ').toLowerCase();
    const gap = run(s, pos, ' \t\n\v\f\r');
    if (tok === '%d' || tok === '%m') {
      if (nd < 1 || nd > 2) return null;
      if (tok === '%d') d = Number(digits);
      else m = Number(digits);
      pos += nd;
    } else if (tok === '%Y') {
      if (nd !== 4 || Number(digits) < 1000) return null;
      y = Number(digits);
      pos += 4;
    } else if (tok === '%b' || tok === '%B') {
      const list = tok === '%b' ? MONTHS : MONTH_NAMES;
      if (!list.includes(word)) return null;
      m = list.indexOf(word) + 1;
      pos += word.length;
    } else if (tok === ' ') {
      if (gap === '') return null;
      pos += gap.length;
    } else {
      if (s.slice(pos, pos + tok.length) !== tok) return null;
      pos += tok.length;
    }
  }
  if (pos !== s.length || y === null || m === null || d === null) return null;
  // #date errors on an impossible day (31 February) and on 0: `try ... otherwise null`.
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (m < 1 || m > 12 || d < 1 || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return {
    date: `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
  };
}

export function miseDate(v: Cell, formats: readonly (readonly string[])[]): MDate | null {
  const s = miseCellText(v);
  if (typeof s !== 'string') return null;
  for (const f of formats) {
    const r = miseDateWith(miseTrim(s) as string, f);
    if (r) return r;
  }
  return null;
}

/** List.Percentile with PercentileMode.ExcelInc (= PERCENTILE.INC = DuckDB quantile_cont). */
export function percentileInc(vals: readonly number[], p: number): number {
  const s = [...vals].sort((a, b) => a - b);
  const h = p * (s.length - 1);
  const lo = Math.floor(h);
  const hi = Math.min(lo + 1, s.length - 1);
  return (s[lo] as number) + (h - lo) * ((s[hi] as number) - (s[lo] as number));
}

/** Csv.Document with QuoteStyle.Csv and Table.PromoteHeaders, then the `Empty To Null` step. */
export function readCsv(text: string, delimiter = ','): Table {
  const rows: string[][] = [];
  let row: string[] = [];
  let f = '';
  let q = false;
  const src = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i] as string;
    if (q) {
      if (ch === '"' && src[i + 1] === '"') {
        f += '"';
        i++;
      } else if (ch === '"') q = false;
      else f += ch;
    } else if (ch === '"') q = true;
    else if (ch === delimiter) {
      row.push(f);
      f = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(f);
      rows.push(row);
      row = [];
      f = '';
    } else f += ch;
  }
  if (f !== '' || row.length > 0) {
    row.push(f);
    rows.push(row);
  }
  const [header, ...body] = rows;
  return {
    columns: header ?? [],
    rows: body.map((r) =>
      (header ?? []).map((_, i) => (r[i] === undefined || r[i] === '' ? null : (r[i] as string))),
    ),
  };
}

const key = (c: unknown) => JSON.stringify(c);

function transform(t: Table, cols: readonly string[], fn: (v: Cell) => Cell): Table {
  const idx = cols.map((c) => {
    const i = t.columns.indexOf(c);
    if (i < 0) throw new Error(`column not found: ${c}`);
    return i;
  });
  return {
    columns: t.columns,
    rows: t.rows.map((r) => r.map((v, i) => (idx.includes(i) ? fn(v) : v))),
  };
}

const GROUPS: Record<string, [string, string]> = {
  none: ['', '.'],
  en: [',', '.'],
  eu: ['.', ','],
  space: [' \u00a0\u202f', ','],
  apostrophe: ["'", '.'],
};

function fences(t: Table, step: Extract<RecipeStep, { op: 'flag_outliers' | 'cap_outliers' }>) {
  if (step.pinned) return { lo: step.pinned.lo, hi: step.pinned.hi };
  const i = t.columns.indexOf(step.column);
  const vals = t.rows.map((r) => r[i]).filter((v): v is number => typeof v === 'number');
  if (vals.length === 0) return { lo: null, hi: null };
  const q1 = percentileInc(vals, 0.25);
  const q3 = percentileInc(vals, 0.75);
  return { lo: q1 - step.k * (q3 - q1), hi: q3 + step.k * (q3 - q1) };
}

/** Run a recipe the way the emitted M does. Returns the table and each cast column's type (Int64 or number). */
export function runRecipeM(
  recipe: Recipe,
  input: Table,
): { table: Table; types: Record<string, string> } {
  let t = input;
  const types: Record<string, string> = {};
  for (const step of recipe.steps) {
    switch (step.op) {
      case 'trim':
        t = transform(t, step.columns, (v) => miseTrim(miseCellText(v)));
        break;
      case 'nullify_tokens': {
        const cols = step.columns[0] === '*' ? t.columns : (step.columns as string[]);
        t = transform(t, cols, (v) => {
          const s = miseCellText(v);
          return typeof s === 'string' && step.tokens.includes(miseTrim(s) as string) ? null : v;
        });
        break;
      }
      case 'standardize_case':
        t = transform(t, step.columns, (v) => {
          const s = miseCellText(v);
          return typeof s === 'string' ? (miseTrim(s) as string).toUpperCase() : v;
        });
        break;
      case 'parse_date': {
        const f = step.formats.map(dateTokens);
        t = transform(t, [step.column], (v) => miseDate(v, f));
        types[step.column] = 'date';
        break;
      }
      case 'cast': {
        const [g, d] = GROUPS[(step.number_format as { label: string }).label] as [string, string];
        const i = t.columns.indexOf(step.column);
        const cells = t.rows.map((r) => miseNumCell(r[i] as Cell, g, d)).filter((c) => c !== null);
        types[step.column] =
          step.to === 'integer' && cells.every((c) => c.whole) ? 'Int64.Type' : 'type number';
        t = transform(t, [step.column], (v) => miseNumCell(v, g, d)?.n ?? null);
        break;
      }
      case 'dedupe': {
        const idx =
          step.columns === null
            ? t.columns.map((_, i) => i)
            : step.columns.map((c) => t.columns.indexOf(c));
        const seen = new Set<string>();
        t = {
          columns: t.columns,
          rows: t.rows.filter((r) => {
            const k = key(idx.map((i) => r[i] as Cell));
            if (seen.has(k)) return false;
            seen.add(k);
            return true;
          }),
        };
        break;
      }
      case 'fill': {
        const i = t.columns.indexOf(step.column);
        const vals = t.rows.map((r) => r[i]).filter((v): v is number => typeof v === 'number');
        const med = vals.length === 0 ? null : percentileInc(vals, 0.5);
        t = transform(t, [step.column], (v) => (v === null ? med : v));
        types[step.column] = 'type number';
        break;
      }
      case 'flag_outliers': {
        const { lo, hi } = fences(t, step);
        const i = t.columns.indexOf(step.column);
        t = {
          columns: [...t.columns, `is_outlier_${step.column}`],
          rows: t.rows.map((r) => {
            const v = r[i] as number | null;
            return [...r, v === null || lo === null || hi === null ? null : v < lo || v > hi];
          }),
        };
        break;
      }
      case 'cap_outliers': {
        const { lo, hi } = fences(t, step);
        t = transform(t, [step.column], (v) =>
          v === null || lo === null || hi === null ? null : Math.min(Math.max(v as number, lo), hi),
        );
        types[step.column] = 'type number';
        break;
      }
      case 'rename': {
        const map = new Map(step.renames.map((r) => [r.from, r.to]));
        t = { columns: t.columns.map((c) => map.get(c) ?? c), rows: t.rows };
        break;
      }
      case 'remove_columns': {
        const keep = t.columns
          .map((c, i) => [c, i] as const)
          .filter(([c]) => !step.columns.includes(c));
        t = {
          columns: keep.map(([c]) => c),
          rows: t.rows.map((r) => keep.map(([, i]) => r[i] as Cell)),
        };
        break;
      }
      default:
        throw new Error(`no mirror for ${step.op}`);
    }
  }
  return { table: t, types };
}
