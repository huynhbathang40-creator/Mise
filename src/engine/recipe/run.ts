// The recipe runner (docs/02 "Cleaning Recipe", replay rules 1-7): schema check, measure the file, compile the
// effective steps, run one `CREATE OR REPLACE TABLE step_n AS ...` per step, report before/after counts.
import type { Recipe, RecipeStep } from '../../contracts/recipe.ts';
import type { WorkerResult } from '../../contracts/worker.ts';
import { recipeStepSchema } from '../../contracts/recipe.ts';
import { compileRecipeSql, compileSteps, numMacro, q, ROW_ID, SqlEmitError, stepTable } from '../../gen/sql/index.ts';
import { EngineError } from '../errors.ts';
import { buildProfile } from '../profile/profile.ts';
import { isText, type ColMeta, type MethodContext, type StepMeta } from '../session.ts';
import { schemaCheck } from './schema-check.ts';
import { addedAfter, describeTable, dropStepTable, requireLoaded, toColInfo, trimTables } from './tables.ts';

type CastStep = Extract<RecipeStep, { op: 'cast' }>;
type Effective = { step: RecipeStep; notes: string[] };

/** Measure the column a numeric cast reads, then decide the effective step (ADR 0007 change two, docs/02 replay rule 7). */
async function effectiveCast(ctx: MethodContext, step: CastStep, table: string, cols: readonly ColMeta[]): Promise<Effective> {
  const col = cols.find((c) => c.name === step.column);
  if (!col) throw new SqlEmitError('column not found', step.id, step.column);
  const label = step.number_format?.label ?? 'none';
  const text = isText(col) ? q(col.name) : `${q(col.name)}::VARCHAR`;
  const r = (
    await ctx.db.query(`WITH c AS (SELECT ${numMacro(label)}(${text}) AS canon FROM ${table})
SELECT count(canon) AS n_ok,
       count(*) FILTER (WHERE canon IS NOT NULL AND regexp_full_match(canon, '[+-]?0\\d+')) AS lead0,
       bool_and(regexp_full_match(canon, '[+-]?\\d+(\\.0+)?')) AS whole,
       max(length(regexp_replace(split_part(canon, '.', 1), '^[+-]', ''))) AS int_digits,
       max(length(split_part(canon, '.', 2))) AS frac_digits
FROM c`)
  )[0];
  const nOk = Number(r?.n_ok ?? 0);
  const asText = (note: string): Effective => ({ step: { id: step.id, op: 'cast', column: step.column, to: 'text' }, notes: [note] });
  if (Number(r?.lead0 ?? 0) > 0) return asText('leading_zeros_kept_text');
  if (nOk === 0) return { step, notes: [] };
  const whole = r?.whole === true;
  const intDigits = Math.max(1, Number(r?.int_digits ?? 1));
  const frac = Number(r?.frac_digits ?? 0);
  if (step.to === 'integer' && whole && intDigits <= 18) return { step, notes: [] };
  const notes: string[] = [];
  const stored = { p: step.precision ?? 0, s: step.scale ?? 0 };
  const hadStored = step.to === 'decimal';
  const scale = Math.max(hadStored ? stored.s : 0, whole && step.to === 'integer' ? 0 : frac);
  const ints = Math.max(hadStored ? stored.p - stored.s : 0, intDigits);
  const precision = ints + scale;
  if (precision > 38) return asText('too_many_digits_kept_text');
  if (step.to === 'integer') notes.push(whole ? 'integer_too_wide_to_decimal' : 'integer_to_decimal');
  else if (precision !== stored.p || scale !== stored.s) notes.push('precision_widened');
  const eff = recipeStepSchema.parse({ ...step, to: 'decimal', precision, scale });
  return { step: eff, notes };
}

async function effectiveStep(ctx: MethodContext, step: RecipeStep, table: string, cols: readonly ColMeta[]): Promise<Effective> {
  if (step.op === 'cast' && (step.to === 'integer' || step.to === 'decimal')) return effectiveCast(ctx, step, table, cols);
  return { step, notes: [] };
}

/** `cells_changed` and `null_after` for one step, by joining the two tables on the stable row id. */
async function measureStep(ctx: MethodContext, step: RecipeStep, prev: StepMeta, next: StepMeta): Promise<{ cells: number; nulls: number }> {
  const p = prev.table as string;
  const n = next.table as string;
  const same = (c: string) => `a.${q(c)}::VARCHAR IS DISTINCT FROM b.${q(c)}::VARCHAR`;
  let cols: string[] = [];
  switch (step.op) {
    case 'trim':
    case 'standardize_case':
      cols = step.columns;
      break;
    case 'nullify_tokens':
      cols = step.columns[0] === '*' ? prev.columns.map((c) => c.name) : step.columns;
      break;
    case 'parse_date':
    case 'cast':
    case 'fill':
    case 'cap_outliers':
      cols = [step.column];
      break;
    case 'flag_outliers': {
      const flag = 'is_outlier_' + step.column;
      const r = await ctx.db.query(`SELECT count(*) FILTER (WHERE ${q(flag)}) AS n FROM ${n}`);
      return { cells: Number(r[0]?.n ?? 0), nulls: 0 };
    }
    default:
      return { cells: 0, nulls: 0 };
  }
  cols = cols.filter((c) => prev.columns.some((x) => x.name === c) && next.columns.some((x) => x.name === c));
  if (cols.length === 0) return { cells: 0, nulls: 0 };
  const changed = cols.map((c) => `count(*) FILTER (WHERE ${same(c)})`).join(' + ');
  const lost =
    step.op === 'parse_date' || step.op === 'cast'
      ? `count(*) FILTER (WHERE a.${q(step.column)} IS NOT NULL AND b.${q(step.column)} IS NULL)`
      : '0';
  const r = await ctx.db.query(
    `SELECT (${changed})::BIGINT AS cells, (${lost})::BIGINT AS nulls FROM ${p} a JOIN ${n} b USING (${ROW_ID})`,
  );
  return { cells: Number(r[0]?.cells ?? 0), nulls: Number(r[0]?.nulls ?? 0) };
}

async function resetToStepZero(ctx: MethodContext): Promise<void> {
  const s = ctx.session;
  for (let n = 1; n < s.steps.length; n++) await dropStepTable(ctx, n);
  s.steps.length = 1;
  s.current = 0;
  s.effective = [];
  const p0 = s.profiles.get(0);
  s.profiles = new Map();
  if (p0) s.profiles.set(0, p0);
}

/** Apply the saved column mapping by renaming the loaded columns back to the names the recipe expects. */
async function applyColumnMap(ctx: MethodContext, recipe: Recipe): Promise<void> {
  const meta = ctx.session.steps[0] as StepMeta;
  let changed = false;
  for (const m of recipe.source.column_map ?? []) {
    const has = (n: string) => meta.columns.some((c) => c.name === n);
    if (has(m.actual) && !has(m.expected)) {
      await ctx.db.exec(`ALTER TABLE step_0 RENAME COLUMN ${q(m.actual)} TO ${q(m.expected)}`);
      const col = meta.columns.find((c) => c.name === m.actual) as ColMeta;
      col.name = m.expected;
      changed = true;
    }
  }
  if (changed) ctx.session.profiles.delete(0);
}

export async function applyRecipe(ctx: MethodContext, recipe: Recipe): Promise<WorkerResult<'applyRecipe'>> {
  requireLoaded(ctx);
  await resetToStepZero(ctx);
  await applyColumnMap(ctx, recipe);

  const check = await schemaCheck(ctx, recipe);
  if (check.missing.length > 0)
    throw new EngineError('SCHEMA_MISMATCH', 'The file is missing columns this recipe needs.', { missing: check.missing });
  if (check.needs_date_order.length > 0)
    throw new EngineError('NEEDS_DATE_ORDER', 'A date column needs its day/month order confirmed.', { columns: check.needs_date_order });
  if (check.needs_number_format.length > 0)
    throw new EngineError('SCHEMA_MISMATCH', 'A number column does not fit its recorded format.', { needs_number_format: check.needs_number_format });

  const s = ctx.session;
  const results: WorkerResult<'applyRecipe'>['steps'] = [];
  const effective: RecipeStep[] = [];
  for (const [i, step] of recipe.steps.entries()) {
    ctx.progress('apply', i, recipe.steps.length);
    const prev = s.steps[i] as StepMeta;
    const n = i + 1;
    if (!prev.table) throw new EngineError('BAD_RECIPE', 'Internal: a step table is missing.', { step: n });
    let eff: Effective;
    let sql: string;
    try {
      eff = await effectiveStep(ctx, step, prev.table, prev.columns);
      const compiled = compileSteps([eff.step], toColInfo(prev.columns), n)[0];
      sql = (compiled as { sql: string }).sql;
    } catch (e) {
      if (e instanceof SqlEmitError || (e instanceof Error && /Binder|Conversion|Catalog/i.test(e.message)))
        throw new EngineError('BAD_RECIPE', `Step ${step.id} cannot run on this file.`, { step: step.id, ...(e instanceof SqlEmitError && e.column ? { column: e.column } : {}) });
      throw e;
    }
    const added = addedAfter(eff.step, prev.columns);
    const flagged = eff.step.op === 'flag_outliers' ? 'is_outlier_' + eff.step.column : null;
    if (flagged !== null && prev.columns.some((c) => c.name === flagged))
      throw new EngineError('BAD_RECIPE', `Step ${step.id} would add a column that already exists.`, { step: step.id });
    try {
      await ctx.db.exec(sql);
    } catch (e) {
      if (e instanceof Error && /memory/i.test(e.message)) throw e;
      throw new EngineError('BAD_RECIPE', `Step ${step.id} cannot run on this file.`, { step: step.id });
    }
    const table = stepTable(n);
    const columns = await describeTable(ctx, table, added);
    const rows = Number((await ctx.db.query(`SELECT count(*)::BIGINT AS n FROM ${table}`))[0]?.n ?? 0);
    const next: StepMeta = { table, columns, rows };
    s.steps[n] = next;
    const m = await measureStep(ctx, eff.step, prev, next);
    results.push({
      id: step.id,
      effective: eff.step,
      rows_before: prev.rows,
      rows_after: rows,
      cells_changed: m.cells,
      null_after: m.nulls,
      notes: eff.notes,
    });
    effective.push(eff.step);
    s.effective = effective.slice();
    s.current = n;
    await trimTables(ctx, n);
  }
  s.current = recipe.steps.length;
  s.profiles = new Map();
  const profile = await buildProfile(ctx, s.current);
  s.profiles.set(s.current, profile);
  const step0 = s.steps[0] as StepMeta;
  return {
    steps: results,
    sql: compileRecipeSql({ name: recipe.name, steps: effective }, toColInfo(step0.columns)),
    profile,
  };
}

/**
 * The recipe with the steps that actually ran, and `expected_columns` types read from the result. This is what the
 * app saves, so a later month starts from measured precision and a decimal never turns into rounded whole numbers.
 */
export function withEffectiveSteps(recipe: Recipe, applied: WorkerResult<'applyRecipe'>): Recipe {
  const steps = applied.steps.map((r) => r.effective);
  const types = new Map<string, Recipe['source']['expected_columns'][number]['type']>();
  for (const s of steps) {
    if (s.op === 'parse_date') types.set(s.column, 'date');
    if (s.op === 'cast') types.set(s.column, s.to);
  }
  const expected_columns = recipe.source.expected_columns.map((c) => {
    const t = types.get(c.name);
    return t && !c.keep_as_text ? { ...c, type: t } : c;
  });
  return { ...recipe, steps, source: { ...recipe.source, expected_columns } };
}
