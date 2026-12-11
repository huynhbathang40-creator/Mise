// Replay rule 1 and 6 (docs/02): compare the recipe with the loaded file before anything runs, and report what
// would need the user's answer (day/month order, number format). Nothing here changes data.
import type { Recipe, RecipeStep } from '../../contracts/recipe.ts';
import type { Profile } from '../../contracts/profile.ts';
import type { WorkerResult } from '../../contracts/worker.ts';
import { q } from '../../gen/sql/index.ts';
import { NUMBER_GRAMMAR, lit } from '../../gen/sql/index.ts';
import { VIEW } from '../profile/checks.ts';
import { buildProfile } from '../profile/profile.ts';
import type { MethodContext } from '../session.ts';
import { requireLoaded } from './tables.ts';

export type SchemaCheck = WorkerResult<'checkSchema'>;

const normalize = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');

function levenshtein(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0] as number;
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j] as number;
      prev[j] = Math.min(tmp + 1, (prev[j - 1] as number) + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length] as number;
}

/** Pair each missing expected column with the closest unused actual column (same letters, or a small edit distance). */
export function suggestRenames(missing: readonly string[], extra: readonly string[]) {
  const out: { expected: string; actual: string }[] = [];
  const used = new Set<string>();
  for (const e of missing) {
    const ne = normalize(e);
    let best: { actual: string; score: number } | null = null;
    for (const a of extra) {
      if (used.has(a)) continue;
      const na = normalize(a);
      const d = levenshtein(ne, na);
      const score = 1 - d / Math.max(ne.length, na.length, 1);
      if ((d === 0 || score >= 0.7) && (!best || score > best.score)) best = { actual: a, score };
    }
    if (best) {
      used.add(best.actual);
      out.push({ expected: e, actual: best.actual });
    }
  }
  return out;
}

/** Tokens a recipe nullifies for a column (so they are not counted as misfits in the number check). */
function tokensFor(recipe: Recipe, column: string, defaults: readonly string[]): string[] {
  const t = new Set(defaults);
  for (const s of recipe.steps)
    if (s.op === 'nullify_tokens' && (s.columns[0] === '*' || (s.columns as readonly string[]).includes(column))) s.tokens.forEach((x) => t.add(x));
  return [...t];
}

function dateOrderNeeds(recipe: Recipe, p0: Profile, resolve: (expected: string) => string | null): string[] {
  const kept = new Set(recipe.source.expected_columns.filter((c) => c.keep_as_text).map((c) => c.name));
  const out: string[] = [];
  for (const col of p0.columns) {
    const check = col.date_order;
    if (!check || col.dominant_type !== 'date') continue;
    const expected = recipe.source.expected_columns.find((c) => resolve(c.name) === col.name)?.name ?? col.name;
    if (kept.has(expected)) continue;
    const step = recipe.steps.find((s): s is Extract<RecipeStep, { op: 'parse_date' }> => s.op === 'parse_date' && s.column === expected);
    const needsAnswer = check.verdict === 'ambiguous' || check.verdict === 'conflict';
    const hasProof = check.verdict === 'day_first_evidence' || check.verdict === 'month_first_evidence' || check.verdict === 'conflict';
    if (!step) {
      if (needsAnswer) out.push(expected);
      continue;
    }
    const rec = step.day_month_order;
    if (rec.value === 'none') {
      if (check.n_numeric_dates > 0 && check.verdict !== 'indifferent') out.push(expected);
      continue;
    }
    // A recorded answer stands unless this file has proof for the other order (and the recording did not already see both).
    const sawBoth = rec.evidence.day_first > 0 && rec.evidence.month_first > 0;
    const contradicts = rec.value === 'dmy' ? check.month_first_proof > 0 : check.day_first_proof > 0;
    if (hasProof && contradicts && !sawBoth) out.push(expected);
  }
  return out;
}

async function numberFormatNeeds(
  ctx: MethodContext,
  recipe: Recipe,
  p0: Profile,
  resolve: (expected: string) => string | null,
): Promise<string[]> {
  const out: string[] = [];
  const meta0 = ctx.session.steps[0];
  if (!meta0) return out;
  for (const s of recipe.steps) {
    if (s.op !== 'cast' || !s.number_format) continue;
    const actual = resolve(s.column);
    const col = p0.columns.find((c) => c.name === actual);
    if (!col || !actual || col.dominant_type !== 'number' || !col.number_format) continue;
    if (col.number_format.verdict === 'unparseable') continue;
    const tokens = tokensFor(recipe, s.column, ctx.config.tokens.missing);
    const grammar = NUMBER_GRAMMAR[s.number_format.label];
    await ctx.db.exec(`CREATE OR REPLACE TEMP VIEW ${VIEW} AS SELECT ${q(actual)} FROM step_0`);
    try {
      const r = await ctx.db.query(
        `SELECT count(*) FILTER (WHERE s IS NOT NULL AND NOT regexp_full_match(s, ${lit(grammar)})) AS misfit FROM (SELECT CASE WHEN ${q(actual)} IS NULL OR mise_trim(${q(actual)}) IN (${tokens.map(lit).join(', ')}) THEN NULL ELSE mise_trim(${q(actual)}) END AS s FROM ${VIEW})`,
      );
      if (Number(r[0]?.misfit ?? 0) > 0) out.push(s.column);
    } finally {
      await ctx.db.exec(`DROP VIEW IF EXISTS ${VIEW}`);
    }
  }
  return out;
}

export async function schemaCheck(ctx: MethodContext, recipe: Recipe, profile0?: Profile): Promise<SchemaCheck> {
  requireLoaded(ctx);
  const actual = (ctx.session.steps[0]?.columns ?? []).map((c) => c.name);
  const map = new Map((recipe.source.column_map ?? []).map((m) => [m.expected, m.actual]));
  const resolve = (expected: string): string | null => {
    if (actual.includes(expected)) return expected;
    const mapped = map.get(expected);
    return mapped !== undefined && actual.includes(mapped) ? mapped : null;
  };
  const expectedNames = recipe.source.expected_columns.map((c) => c.name);
  const resolved = expectedNames.map(resolve);
  const missing = expectedNames.filter((_, i) => resolved[i] === null);
  const usedActual = new Set(resolved.filter((x): x is string => x !== null));
  const extra = actual.filter((a) => !usedActual.has(a));
  const rename_suggestions = suggestRenames(missing, extra);

  let needs_date_order: string[] = [];
  let needs_number_format: string[] = [];
  const reads = recipe.steps.some((s) => s.op === 'parse_date' || s.op === 'cast') || true;
  if (reads) {
    const p0 = profile0 ?? ctx.session.profiles.get(0) ?? (await buildProfile(ctx, 0));
    ctx.session.profiles.set(0, p0);
    needs_date_order = dateOrderNeeds(recipe, p0, resolve);
    needs_number_format = await numberFormatNeeds(ctx, recipe, p0, resolve);
  }
  return {
    matches:
      missing.length === 0 && extra.length === 0 && needs_date_order.length === 0 && needs_number_format.length === 0,
    missing,
    extra,
    rename_suggestions,
    needs_date_order,
    needs_number_format,
  };
}
