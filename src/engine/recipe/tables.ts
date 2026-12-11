// Step tables: create, describe, drop, rebuild (ADR 0002 "keep memory flat": step 0, the current and the previous).
import type { RecipeStep } from '../../contracts/recipe.ts';
import { compileSteps, q, ROW_ID, stepOutputColumns, stepTable, type ColInfo } from '../../gen/sql/index.ts';
import { EngineError } from '../errors.ts';
import type { ColMeta, MethodContext, StepMeta } from '../session.ts';
import { isText } from '../session.ts';

export const toColInfo = (cols: readonly ColMeta[]): ColInfo[] => cols.map((c) => ({ name: c.name, text: isText(c) }));

export async function describeTable(ctx: MethodContext, table: string, addedHint: ReadonlySet<string>): Promise<ColMeta[]> {
  const rows = await ctx.db.query(`DESCRIBE ${table}`);
  return rows
    .filter((r) => r.column_name !== ROW_ID)
    .map((r) => ({
      name: String(r.column_name),
      type: String(r.column_type),
      added: addedHint.has(String(r.column_name)),
    }));
}

export async function countRows(ctx: MethodContext, table: string): Promise<number> {
  const r = await ctx.db.query(`SELECT count(*)::BIGINT AS n FROM ${table}`);
  return Number(r[0]?.n ?? 0);
}

/** Which columns are Mise's own after a step. */
export function addedAfter(step: RecipeStep, before: readonly ColMeta[]): Set<string> {
  const added = new Set(before.filter((c) => c.added).map((c) => c.name));
  switch (step.op) {
    case 'flag_outliers':
      added.add('is_outlier_' + step.column);
      break;
    case 'rename':
      for (const r of step.renames) if (added.delete(r.from)) added.add(r.to);
      break;
    case 'remove_columns':
      for (const n of step.columns) added.delete(n);
      break;
    default:
  }
  return added;
}

export function requireLoaded(ctx: MethodContext) {
  if (!ctx.session.loaded || !ctx.session.steps[0]?.table)
    throw new EngineError('BAD_PARAMS', 'No file is loaded. Call loadFile first.', null);
  return ctx.session.loaded;
}

export async function dropStepTable(ctx: MethodContext, n: number): Promise<void> {
  const meta = ctx.session.steps[n];
  if (!meta?.table) return;
  await ctx.db.exec(`DROP TABLE IF EXISTS ${q(meta.table)}`);
  meta.table = null;
}

/** Keep step 0, the current step and the one before it; drop the rest. */
export async function trimTables(ctx: MethodContext, current: number): Promise<void> {
  for (let n = 1; n < ctx.session.steps.length; n++) {
    if (n === current || n === current - 1) continue;
    await dropStepTable(ctx, n);
  }
}

/** Make sure the table of step `k` exists, rebuilding from the nearest earlier table with the effective steps. */
export async function ensureStep(ctx: MethodContext, k: number): Promise<StepMeta> {
  const { steps, effective } = ctx.session;
  const target = steps[k];
  if (!target) throw new EngineError('BAD_PARAMS', `No step ${k}.`, { step: k });
  if (target.table) return target;
  let from = k - 1;
  while (from > 0 && !steps[from]?.table) from--;
  const base = steps[from] as StepMeta;
  const compiled = compileSteps(effective.slice(from, k), toColInfo(base.columns), from + 1);
  for (let i = 0; i < compiled.length; i++) {
    const n = from + 1 + i;
    try {
      await ctx.db.exec((compiled[i] as { sql: string }).sql);
    } catch {
      throw new EngineError('BAD_RECIPE', `Step ${n} could not be rebuilt.`, { step: n });
    }
    (steps[n] as StepMeta).table = stepTable(n);
    if (n !== k) await dropStepTable(ctx, n - 1 === from ? -1 : n - 1);
  }
  return target;
}

export { stepOutputColumns };
