// recipe.sql: macros first, then one `CREATE OR REPLACE TABLE step_n AS ...` per step (docs/02 replay rule 2).
import type { Recipe, RecipeStep } from '../../contracts/recipe.ts';
import { lit, q } from './ident.ts';
import { macroSql, macrosFor } from './macros.ts';
import { compileStepBody, ROW_ID, stepOutputColumns, stepTable, type ColInfo } from './steps.ts';

export interface CompiledStep {
  id: string;
  op: RecipeStep['op'];
  /** The full `CREATE OR REPLACE TABLE step_n AS ...` statement (no trailing semicolon). */
  sql: string;
  /** Data columns after this step. */
  columns: ColInfo[];
}

/** Compile steps against the columns of `step_0`. `first` is the number of the first step table (default 1). */
export function compileSteps(
  steps: readonly RecipeStep[],
  columns0: readonly ColInfo[],
  first = 1,
): CompiledStep[] {
  const out: CompiledStep[] = [];
  let cols: ColInfo[] = [...columns0];
  steps.forEach((step, i) => {
    const n = first + i;
    const body = compileStepBody(step, cols, stepTable(n - 1));
    cols = stepOutputColumns(step, cols);
    out.push({ id: step.id, op: step.op, sql: `CREATE OR REPLACE TABLE ${stepTable(n)} AS\n${body}`, columns: cols });
  });
  return out;
}

/** What loading puts in `step_0`: every column as text plus the stable row id (docs/02 compile rule 1). */
export interface LoadSqlOptions {
  /** Path DuckDB reads (`input.csv` in the browser). */
  path: string;
  delimiter: string | null;
  /** 1-based first row of the header; rows above it are skipped. */
  headerRow: number;
  /** Final column names (blank and repeated headers already made unique). */
  names: readonly string[];
  /** Keep only the first N rows (profile a sample of a huge file). */
  sampleRows: number | null;
}

export function compileLoadSql(o: LoadSqlOptions): string {
  const opts = [
    lit(o.path),
    'header = true',
    `skip = ${o.headerRow - 1}`,
    ...(o.delimiter === null ? [] : [`delim = ${lit(o.delimiter)}`]),
    `names = [${o.names.map(lit).join(', ')}]`,
    'all_varchar = true',
    'null_padding = true',
    // The parallel scanner refuses null_padding with quoted newlines; DuckDB-WASM here is single-threaded anyway.
    'parallel = false',
  ];
  const limit = o.sampleRows === null ? '' : `\nLIMIT ${o.sampleRows}`;
  return `CREATE OR REPLACE TABLE ${stepTable(0)} AS\nSELECT row_number() OVER () AS ${ROW_ID}, * FROM read_csv(${opts.join(', ')})${limit}`;
}

/**
 * The whole `recipe.sql` of the (effective) steps, macros first. Deterministic: no clock, no locale.
 * `columns0` are the data columns of `step_0`.
 */
export function compileRecipeSql(recipe: Pick<Recipe, 'name' | 'steps'>, columns0: readonly ColInfo[]): string {
  const compiled = compileSteps(recipe.steps, columns0);
  const head = [
    `-- Mise cleaning recipe: ${recipe.name.replace(/[\r\n]+/g, ' ')}`,
    `-- step_0 is the loaded file (every column text) with ${ROW_ID} = row_number() OVER () as its first column.`,
    ...macrosFor(recipe.steps).map(macroSql),
  ];
  const body = compiled.map((c, i) => `-- ${c.id}: ${c.op}${stepColumns(recipe.steps[i] as RecipeStep)}\n${c.sql};`);
  return [...head, '', ...body, '', `-- final table: ${stepTable(compiled.length)} (drop ${ROW_ID} on export; ORDER BY ${ROW_ID})`, ''].join('\n');
}

function stepColumns(step: RecipeStep): string {
  const cols =
    'columns' in step && step.columns ? step.columns : 'column' in step ? [step.column] : [];
  return cols.length ? ` ${cols.map(q).join(', ').replace(/[\r\n]+/g, ' ')}` : '';
}
