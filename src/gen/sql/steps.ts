// One SQL emitter per recipe op (docs/02 "Recipe compile rules (SQL)"). Pure and deterministic: same step and
// same column list give byte-identical text. Emitters read only the step and the columns of the previous table,
// never the file, the device locale or a global setting (ADR 0007).
import type { RecipeStep } from '../../contracts/recipe.ts';
import { lit, num, q, SqlEmitError } from './ident.ts';
import { numMacro } from './macros.ts';

/** A data column of a step table. `text` is true for VARCHAR; `_mise_row` is never listed. */
export interface ColInfo {
  name: string;
  text: boolean;
}

export const ROW_ID = '_mise_row';
export const stepTable = (n: number) => `step_${n}`;

const names = (cols: readonly ColInfo[]) => cols.map((c) => c.name);

function colOf(step: RecipeStep, cols: readonly ColInfo[], name: string): ColInfo {
  const c = cols.find((x) => x.name === name);
  if (!c) throw new SqlEmitError(`step ${step.id}: column not found`, step.id, name);
  return c;
}

/** The column as text for functions that need VARCHAR (a no-op for text columns). */
const asText = (c: ColInfo) => (c.text ? q(c.name) : `${q(c.name)}::VARCHAR`);

function replaceList(items: string[]): string {
  return `SELECT * REPLACE (\n${items.map((i) => `  ${i}`).join(',\n')}\n)`;
}

const dateExpr = (input: string, formats: readonly string[]) =>
  `COALESCE(${formats.map((f) => `mise_year_ok(try_strptime(mise_trim(${input}), ${lit(f)}))`).join(', ')})::DATE`;

/** Fences in exactly the order of operations the M text uses (docs/02 "Outliers"). */
function fences(step: Extract<RecipeStep, { op: 'flag_outliers' | 'cap_outliers' }>, c: ColInfo) {
  const v = `${q(c.name)}::DOUBLE`;
  const k = num(step.k);
  const cte = step.recompute
    ? `WITH f AS (SELECT quantile_cont(${v}, 0.25) AS _mise_q1, quantile_cont(${v}, 0.75) AS _mise_q3 FROM %PREV%)\n`
    : '';
  const lo = step.recompute ? `f._mise_q1 - ${k}*(f._mise_q3-f._mise_q1)` : num(step.pinned?.lo ?? 0);
  const hi = step.recompute ? `f._mise_q3 + ${k}*(f._mise_q3-f._mise_q1)` : num(step.pinned?.hi ?? 0);
  return { v, cte, lo, hi, from: step.recompute ? '%PREV%, f' : '%PREV%' };
}

/** `SELECT ... FROM <prev>` for one step. `prev` is the previous step table name. */
export function compileStepBody(step: RecipeStep, cols: readonly ColInfo[], prev: string): string {
  switch (step.op) {
    case 'trim':
      return `${replaceList(
        step.columns.map((n) => `mise_trim(${asText(colOf(step, cols, n))}) AS ${q(n)}`),
      )}\nFROM ${prev}`;
    case 'nullify_tokens': {
      const targets = step.columns[0] === '*' ? cols : step.columns.map((n) => colOf(step, cols, n));
      if (targets.length === 0) throw new SqlEmitError('no columns to nullify', step.id);
      const toks = step.tokens.map(lit).join(', ');
      return `${replaceList(
        targets.map(
          (c) => `CASE WHEN mise_trim(${asText(c)}) IN (${toks}) THEN NULL ELSE ${q(c.name)} END AS ${q(c.name)}`,
        ),
      )}\nFROM ${prev}`;
    }
    case 'standardize_case':
      return `${replaceList(
        step.columns.map((n) => `mise_upper(${asText(colOf(step, cols, n))}) AS ${q(n)}`),
      )}\nFROM ${prev}`;
    case 'parse_date': {
      const c = colOf(step, cols, step.column);
      return `${replaceList([`${dateExpr(asText(c), step.formats)} AS ${q(c.name)}`])}\nFROM ${prev}`;
    }
    case 'cast': {
      const c = colOf(step, cols, step.column);
      const label = step.number_format?.label ?? 'none';
      let expr: string;
      switch (step.to) {
        case 'integer':
          expr = `mise_whole(${numMacro(label)}(${asText(c)}))`;
          break;
        case 'decimal':
          expr = `TRY_CAST(${numMacro(label)}(${asText(c)}) AS DECIMAL(${step.precision},${step.scale}))`;
          break;
        case 'date':
          expr = `mise_year_ok(try_strptime(mise_trim(${asText(c)}), '%Y-%m-%d'))::DATE`;
          break;
        case 'text':
          expr = `CAST(${q(c.name)} AS VARCHAR)`;
          break;
        case 'boolean':
          expr = `mise_bool(${asText(c)})`;
          break;
      }
      return `${replaceList([`${expr} AS ${q(c.name)}`])}\nFROM ${prev}`;
    }
    case 'dedupe': {
      const keys = step.columns ? step.columns.map((n) => colOf(step, cols, n).name) : names(cols);
      if (keys.length === 0) throw new SqlEmitError('dedupe needs at least one column', step.id);
      return `SELECT * FROM ${prev}\nQUALIFY row_number() OVER (PARTITION BY ${keys.map(q).join(', ')} ORDER BY ${ROW_ID}) = 1\nORDER BY ${ROW_ID}`;
    }
    case 'fill': {
      const c = colOf(step, cols, step.column);
      if (step.method === 'median') {
        const v = `${q(c.name)}::DOUBLE`;
        return `WITH m AS (SELECT quantile_cont(${v}, 0.5) AS _mise_med FROM ${prev})\nSELECT ${prev}.* REPLACE (COALESCE(${v}, m._mise_med) AS ${q(c.name)})\nFROM ${prev}, m\nORDER BY ${ROW_ID}`;
      }
      if (step.method === 'value') {
        const v = step.value as string | number;
        const literal = c.text || typeof v === 'string' ? lit(String(v)) : num(v);
        return `SELECT * REPLACE (COALESCE(${q(c.name)}, ${literal}) AS ${q(c.name)})\nFROM ${prev}`;
      }
      return `SELECT * REPLACE (last_value(${q(c.name)} IGNORE NULLS) OVER (ORDER BY ${ROW_ID} ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS ${q(c.name)})\nFROM ${prev}\nORDER BY ${ROW_ID}`;
    }
    case 'remove_null_rows': {
      const tests = step.columns.map((n) => `${q(colOf(step, cols, n).name)} IS NOT NULL`);
      return `SELECT * FROM ${prev}\nWHERE ${tests.join(' AND ')}\nORDER BY ${ROW_ID}`;
    }
    case 'flag_outliers': {
      const c = colOf(step, cols, step.column);
      const f = fences(step, c);
      const flag = `(${f.v} < ${f.lo} OR ${f.v} > ${f.hi}) AS ${q('is_outlier_' + c.name)}`;
      return `${f.cte.replaceAll('%PREV%', prev)}SELECT ${prev}.*, ${flag}\nFROM ${f.from.replaceAll('%PREV%', prev)}\nORDER BY ${ROW_ID}`;
    }
    case 'cap_outliers': {
      const c = colOf(step, cols, step.column);
      const f = fences(step, c);
      const capped = `CASE WHEN ${q(c.name)} IS NULL THEN NULL ELSE LEAST(GREATEST(${f.v}, ${f.lo}), ${f.hi}) END AS ${q(c.name)}`;
      return `${f.cte.replaceAll('%PREV%', prev)}SELECT ${prev}.* REPLACE (${capped})\nFROM ${f.from.replaceAll('%PREV%', prev)}\nORDER BY ${ROW_ID}`;
    }
    case 'rename': {
      for (const r of step.renames) colOf(step, cols, r.from);
      return `SELECT * RENAME (${step.renames.map((r) => `${q(r.from)} AS ${q(r.to)}`).join(', ')})\nFROM ${prev}`;
    }
    case 'remove_columns': {
      for (const n of step.columns) colOf(step, cols, n);
      if (step.columns.length >= cols.length) throw new SqlEmitError('cannot remove every column', step.id);
      return `SELECT * EXCLUDE (${step.columns.map(q).join(', ')})\nFROM ${prev}`;
    }
  }
}

/** The data columns after a step. Mirrors `compileStepBody` so the engine and the emitter agree on names and types. */
export function stepOutputColumns(step: RecipeStep, cols: readonly ColInfo[]): ColInfo[] {
  const retype = (name: string, text: boolean) => cols.map((c) => (c.name === name ? { name, text } : c));
  switch (step.op) {
    case 'trim':
    case 'nullify_tokens':
    case 'standardize_case':
    case 'dedupe':
    case 'remove_null_rows':
      return [...cols];
    case 'parse_date':
      return retype(step.column, false);
    case 'cast':
      return retype(step.column, step.to === 'text');
    case 'fill':
      return step.method === 'median' ? retype(step.column, false) : [...cols];
    case 'cap_outliers':
      return retype(step.column, false);
    case 'flag_outliers':
      return [...cols, { name: 'is_outlier_' + step.column, text: false }];
    case 'rename': {
      const m = new Map(step.renames.map((r) => [r.from, r.to]));
      return cols.map((c) => ({ name: m.get(c.name) ?? c.name, text: c.text }));
    }
    case 'remove_columns': {
      const drop = new Set(step.columns);
      return cols.filter((c) => !drop.has(c.name));
    }
  }
}
