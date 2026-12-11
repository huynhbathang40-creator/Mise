// Deterministic chart auto-pick (docs/03 "Auto-pick rules"; skill chart-selection-dashboard). No AI, no randomness: the
// same profile always gives the same DashboardSpec, which is stored in the recipe so next month's file gets the same
// dashboard. Input is the column profile (semantic types come from the engine); output is validated by the contract.
import { dashboardSpecSchema } from '../contracts/dashboard.ts';
import type { DashboardSpec, Grain, Measure, Panel } from '../contracts/dashboard.ts';
import type { ColumnProfile } from '../contracts/profile.ts';

/** The part of a column profile the rules read (so tests can pass small fixtures). */
export type PickColumn = Pick<
  ColumnProfile,
  'name' | 'semantic_type' | 'distinct_approx' | 'count' | 'missing' | 'mean' | 'min' | 'max'
>;

export const MAX_TREND_BUCKETS = 60;
const KEY_CATEGORY_MIN = 3;
const KEY_CATEGORY_MAX = 12;
const DONUT_MAX = 5;
const CATEGORY_TIME_MAX = 6;
const TOP_N = 10;
const HISTOGRAM_BINS = 20;
const SCATTER_SAMPLE = 5000;
const PRIMARY_NAME = /revenue|sales|amount|doanh\s*thu|value/i;

const present = (c: PickColumn) => Math.max(0, c.count - c.missing);
/** Estimated total: mean x non-missing cells (the profile keeps the mean, not the sum). */
const sumOf = (c: PickColumn) => (c.mean ?? 0) * present(c);

export const isPartToWhole = (c: PickColumn) => c.min !== null && Number(c.min) >= 0;

/** Primary measure: a name like revenue|sales|amount|doanh thu|value, else the highest sum, then the fewest nulls. */
export function pickPrimaryMeasure(measures: readonly PickColumn[]): PickColumn | null {
  const named = measures.filter((c) => PRIMARY_NAME.test(c.name));
  const pool = named.length > 0 ? named : measures;
  return (
    [...pool].sort(
      (a, b) => sumOf(b) - sumOf(a) || a.missing - b.missing || a.name.localeCompare(b.name),
    )[0] ?? null
  );
}

/** Primary date: a real date before a year column; then the fewest nulls, then the most distinct values. */
export function pickPrimaryDate(columns: readonly PickColumn[]): PickColumn | null {
  const rank = (c: PickColumn) => (c.semantic_type === 'date' ? 0 : 1);
  return (
    columns
      .filter((c) => c.semantic_type === 'date' || c.semantic_type === 'year')
      .sort(
        (a, b) =>
          rank(a) - rank(b) || a.missing - b.missing || b.distinct_approx - a.distinct_approx,
      )[0] ?? null
  );
}

/** Key categories: 3 to 12 distinct values, the fewest nulls first (ties: fewer distinct, then name). At most 2. */
export function pickKeyCategories(columns: readonly PickColumn[]): PickColumn[] {
  return columns
    .filter(
      (c) =>
        (c.semantic_type === 'category' || c.semantic_type === 'geo') &&
        c.distinct_approx >= KEY_CATEGORY_MIN &&
        c.distinct_approx <= KEY_CATEGORY_MAX,
    )
    .sort(
      (a, b) =>
        a.missing - b.missing ||
        a.distinct_approx - b.distinct_approx ||
        a.name.localeCompare(b.name),
    )
    .slice(0, 2);
}

/**
 * Top-N column: high-cardinality text (over 50 distinct values). Extension of the table in docs/03: a category with 13 to
 * 50 values is too wide for a breakdown, so it gets a top 10 + "Other" too. Fewest nulls first, then the most distinct.
 */
export function pickTopNColumn(columns: readonly PickColumn[]): PickColumn | null {
  return (
    columns
      .filter(
        (c) =>
          c.semantic_type === 'high_card_text' ||
          ((c.semantic_type === 'category' || c.semantic_type === 'geo') &&
            c.distinct_approx > KEY_CATEGORY_MAX),
      )
      .sort(
        (a, b) =>
          a.missing - b.missing ||
          b.distinct_approx - a.distinct_approx ||
          a.name.localeCompare(b.name),
      )[0] ?? null
  );
}

const DAY = 86_400_000;
function parseDay(s: string | null): number | null {
  const m = s === null ? null : /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
}

/** The finest grain that keeps the trend within 60 buckets (day, week, month, quarter, year). A year column is yearly. */
export function pickGrain(date: Pick<PickColumn, 'semantic_type' | 'min' | 'max'>): Grain {
  if (date.semantic_type === 'year') return 'year';
  const lo = parseDay(date.min);
  const hi = parseDay(date.max);
  if (lo === null || hi === null || hi < lo) return 'month';
  const days = (hi - lo) / DAY + 1;
  if (days <= MAX_TREND_BUCKETS) return 'day';
  if (days / 7 <= MAX_TREND_BUCKETS) return 'week';
  if (days / 30.4375 <= MAX_TREND_BUCKETS) return 'month';
  if (days / 91.3125 <= MAX_TREND_BUCKETS) return 'quarter';
  return 'year';
}

const sum = (column: string): Measure => ({ agg: 'sum', column });
const COUNT: Measure = { agg: 'count', column: null };

export function buildDashboardSpec(columns: readonly PickColumn[]): DashboardSpec {
  const measures = columns.filter((c) => c.semantic_type === 'measure');
  const primary = pickPrimaryMeasure(measures);
  const second =
    measures
      .filter((c) => c !== primary)
      .sort((a, b) => sumOf(b) - sumOf(a) || a.name.localeCompare(b.name))[0] ?? null;
  const date = pickPrimaryDate(columns);
  const cats = pickKeyCategories(columns);
  const highCard = pickTopNColumn(columns);
  const grain = date ? pickGrain(date) : null;
  const measure: Measure = primary ? sum(primary.name) : COUNT;
  const partToWhole = primary === null || isPartToWhole(primary);

  // KPI cards (2 to 4): total, row count, average, then a second measure or the key category's distinct count.
  const kpis: DashboardSpec['kpis'] = primary
    ? [
        { id: 'total', measure: sum(primary.name) },
        { id: 'rows', measure: COUNT },
        { id: 'average', measure: { agg: 'avg', column: primary.name } },
      ]
    : [{ id: 'rows', measure: COUNT }];
  if (second) kpis.push({ id: 'second', measure: sum(second.name) });
  else if (cats[0])
    kpis.push({ id: 'distinct', measure: { agg: 'count_distinct', column: cats[0].name } });
  else if (highCard)
    kpis.push({ id: 'distinct', measure: { agg: 'count_distinct', column: highCard.name } });

  const panels: Panel[] = [];
  if (date && grain)
    panels.push({ id: 'trend', kind: 'trend', chart: 'line', measure, date: date.name, grain });

  // Breakdown: horizontal bar sorted desc; a donut only for at most 5 parts of a non-negative sum.
  cats.forEach((c, i) =>
    panels.push({
      id: `by-${i + 1}`,
      kind: 'breakdown',
      chart:
        c.distinct_approx <= DONUT_MAX && partToWhole && measure.agg === 'sum' ? 'donut' : 'bar',
      measure,
      category: c.name,
    }),
  );
  // No measure and no key category: count the first category (any size under 13 values) instead; a wider one gets the top-N below.
  if (!primary && cats.length === 0 && !highCard) {
    const any = columns.find((c) => c.semantic_type === 'category' || c.semantic_type === 'geo');
    if (any)
      panels.push({
        id: 'by-1',
        kind: 'breakdown',
        chart: 'bar',
        measure: COUNT,
        category: any.name,
      });
  }

  const timeCat = date ? cats.find((c) => c.distinct_approx <= CATEGORY_TIME_MAX) : undefined;
  if (date && grain && timeCat)
    panels.push({
      id: 'cat-time',
      kind: 'category_time',
      chart: partToWhole && measure.agg === 'sum' ? 'stacked_bar' : 'multi_line',
      measure,
      date: date.name,
      grain,
      category: timeCat.name,
    });
  if (highCard)
    panels.push({
      id: 'top-1',
      kind: 'top_n',
      chart: 'bar',
      measure,
      category: highCard.name,
      limit: TOP_N,
      other: true,
    });
  if (primary && !date)
    panels.push({
      id: 'dist',
      kind: 'distribution',
      chart: 'histogram',
      measure: { agg: 'sum', column: primary.name },
      bins: HISTOGRAM_BINS,
    });
  if (primary && second)
    panels.push({
      id: 'rel',
      kind: 'relationship',
      chart: 'scatter',
      x: primary.name,
      y: second.name,
      sample: SCATTER_SAMPLE,
    });

  return dashboardSpecSchema.parse({
    mise_dashboard: 1,
    kpis: kpis.slice(0, 4),
    panels: panels.slice(0, 12),
    filters: { date: date?.name ?? null, categories: cats.map((c) => c.name) },
  });
}
