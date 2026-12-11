// Auto-Clean (docs/02 "Auto-Clean"): a pure function from a `Profile` (plus the user's answers) to a Cleaning Recipe.
// Conservative defaults: trim, nullify tokens, standardize case, parse dates, cast numbers, exact dedupe, flag outliers.
// Fill and cap are opt-in. It never guesses an ambiguous date order or number format (D13, D14): it asks.
// Pure: no DuckDB, no clock (`created` is passed in), so the app can call it on the main thread from a `Profile`.
import type { ColumnProfile, Profile } from '../../contracts/profile.ts';
import type { Recipe, RecipeStep } from '../../contracts/recipe.ts';
import { NUMBER_FORMATS, numericDayMonthOrder, recipeSchema } from '../../contracts/recipe.ts';
import type { NumberFormat } from '../../contracts/recipe.ts';

type Label = NumberFormat['label'];
type Source = Omit<Recipe['source'], 'expected_columns' | 'column_map'>;
type Draft = RecipeStep extends infer S ? (S extends { id: string } ? Omit<S, 'id'> : never) : never;

export interface AutoCleanAnswers {
  /** Day/month order per ambiguous date column; `text` keeps the column as text (docs/ux/01 option C). */
  date_order?: Record<string, 'dmy' | 'mdy' | 'text'>;
  /** Number format per ambiguous number column; `text` keeps the column as text. */
  number_format?: Record<string, Exclude<Label, 'none'> | 'text'>;
}

export interface AutoCleanOptions {
  name: string;
  /** ISO 8601 with offset. Passed in: emitters never read a clock (ADR 0001). */
  created: string;
  source: Source;
  /** The tokens `nullify_tokens` stores (the Health Score config's `tokens.missing`). */
  tokens: readonly string[];
  /** Opt-in: fill missing numbers with the median in these columns. */
  fill_median?: readonly string[];
  /** Opt-in: cap outliers (IQR) in these columns instead of flagging them. */
  cap_outliers?: readonly string[];
  iqr_k?: number;
}

export type AutoCleanResult =
  | { ok: true; recipe: Recipe }
  | { ok: false; needs: { date_order: string[]; number_format: string[] } };

const numberFormat = (label: Label, source: NumberFormat['source']): NumberFormat => ({
  label,
  decimal: NUMBER_FORMATS[label].decimal,
  group: NUMBER_FORMATS[label].group,
  source,
});

function buildDateStep(col: ColumnProfile, answer: 'dmy' | 'mdy' | undefined): Extract<Draft, { op: 'parse_date' }> | { ask: true } | null {
  const check = col.date_order;
  const found = col.hints?.date_formats ?? [];
  if (found.length === 0) return null;
  let order: 'dmy' | 'mdy' | null = null;
  let source: 'user' | 'evidence' | 'none_needed' = 'none_needed';
  const v = check?.verdict ?? 'none';
  if (answer) [order, source] = [answer, 'user'];
  else if (v === 'day_first_evidence' || v === 'indifferent') [order, source] = ['dmy', 'evidence'];
  else if (v === 'month_first_evidence') [order, source] = ['mdy', 'evidence'];
  else if (v === 'ambiguous' || v === 'conflict') return { ask: true };
  const formats = found.filter((f) => {
    const o = numericDayMonthOrder(f);
    return o === null || o === order;
  });
  if (formats.length === 0) return null;
  const numeric = formats.some((f) => numericDayMonthOrder(f) !== null);
  return {
    op: 'parse_date',
    column: col.name,
    formats,
    day_month_order: {
      value: numeric ? (order ?? 'dmy') : 'none',
      source: numeric ? (source === 'none_needed' ? 'evidence' : source) : 'none_needed',
      evidence: { day_first: check?.day_first_proof ?? 0, month_first: check?.month_first_proof ?? 0, ambiguous: check?.ambiguous ?? 0 },
    },
  };
}

export function buildAutoCleanRecipe(profile: Profile, answers: AutoCleanAnswers, o: AutoCleanOptions): AutoCleanResult {
  const needs = { date_order: [] as string[], number_format: [] as string[] };
  const steps: Draft[] = [];
  const expected: Recipe['source']['expected_columns'] = [];
  const cols = profile.columns;

  const padded = cols.filter((c) => (c.hints?.padded ?? 0) > 0).map((c) => c.name);
  if (padded.length > 0) steps.push({ op: 'trim', columns: padded });
  const pseudo = cols.filter((c) => (c.hints?.pseudo_null ?? 0) > 0).map((c) => c.name);
  if (pseudo.length > 0) steps.push({ op: 'nullify_tokens', columns: pseudo, tokens: [...o.tokens] });
  const variants = cols.filter((c) => c.dominant_type === 'text' && c.hints?.case_variants).map((c) => c.name);
  if (variants.length > 0) steps.push({ op: 'standardize_case', columns: variants, case: 'upper' });

  const typeOf = new Map<string, Recipe['source']['expected_columns'][number]>();
  const typed: Draft[] = [];
  for (const c of cols) {
    if (c.dominant_type === 'date') {
      const ans = answers.date_order?.[c.name];
      if (ans === 'text') {
        typeOf.set(c.name, { name: c.name, type: 'text', keep_as_text: true });
        continue;
      }
      const s = buildDateStep(c, ans);
      if (s && 'ask' in s) needs.date_order.push(c.name);
      else if (s) {
        typed.push(s);
        typeOf.set(c.name, { name: c.name, type: 'date' });
      }
    } else if (c.dominant_type === 'number') {
      const nf = c.number_format;
      const num = c.hints?.numeric;
      if (!nf || nf.verdict === 'unparseable') continue;
      let label: Label | null = null;
      let source: NumberFormat['source'] = 'evidence';
      if (nf.verdict === 'none_needed') [label, source] = ['none', 'none_needed'];
      else if (nf.verdict === 'ambiguous') {
        const a = answers.number_format?.[c.name];
        if (a === 'text') continue;
        if (a) [label, source] = [a, 'user'];
        else needs.number_format.push(c.name);
      } else label = nf.label;
      if (!label) continue;
      const format = numberFormat(label, source);
      if (!num) {
        // No measurement exists until the format is chosen: let the engine measure on the file and widen (ADR 0007).
        if (nf.verdict === 'ambiguous') {
          typed.push({ op: 'cast', column: c.name, to: 'integer', number_format: format });
          typeOf.set(c.name, { name: c.name, type: 'decimal' });
        }
        continue;
      }
      if (num.whole && num.precision <= 18) {
        typed.push({ op: 'cast', column: c.name, to: 'integer', number_format: format });
        typeOf.set(c.name, { name: c.name, type: 'integer' });
      } else {
        typed.push({ op: 'cast', column: c.name, to: 'decimal', precision: num.precision, scale: num.scale, number_format: format });
        typeOf.set(c.name, { name: c.name, type: 'decimal' });
      }
    } else if (c.dominant_type === 'boolean') {
      typed.push({ op: 'cast', column: c.name, to: 'boolean' });
      typeOf.set(c.name, { name: c.name, type: 'boolean' });
    }
  }
  if (needs.date_order.length > 0 || needs.number_format.length > 0) return { ok: false, needs };
  steps.push(...typed);

  if (profile.issues.some((i) => i.id === 'duplicate_rows' && i.affected_count > 0)) steps.push({ op: 'dedupe', columns: null });
  const k = o.iqr_k ?? 1.5;
  for (const name of o.fill_median ?? []) steps.push({ op: 'fill', column: name, method: 'median' });
  const cap = new Set(o.cap_outliers ?? []);
  for (const name of cap) steps.push({ op: 'cap_outliers', column: name, method: 'iqr', k, recompute: true });
  for (const i of profile.issues)
    if (i.id === 'outliers' && i.column && !cap.has(i.column))
      steps.push({ op: 'flag_outliers', column: i.column, method: 'iqr', k, recompute: true });

  for (const c of cols) expected.push(typeOf.get(c.name) ?? { name: c.name, type: 'text' });
  const recipe = recipeSchema.parse({
    mise_recipe: 1,
    name: o.name,
    created: o.created,
    source: { ...o.source, expected_columns: expected },
    steps: steps.map((s, i) => ({ ...s, id: `s${i + 1}` })),
  });
  return { ok: true, recipe };
}
