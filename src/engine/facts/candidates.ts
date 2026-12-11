// Which facts to try for a dashboard spec (docs/05 step 1): what the dashboard already shows decides what is worth saying.
import type { DashboardSpec, Grain, Measure } from '../../contracts/dashboard.ts';
import type { InsightKind } from '../../contracts/insight.ts';

export type Candidate =
  | {
      kind: 'period_change' | 'best_period' | 'worst_period' | 'trend_direction';
      date: string;
      grain: Grain;
      measure: Measure;
    }
  | { kind: 'top_category_share' | 'concentration_top3'; category: string; measure: Measure }
  | { kind: 'outlier_count'; column: string };

const key = (m: Measure) => `${m.agg}:${m.column ?? ''}`;

/** Panels and key numbers of the spec, turned into a de-duplicated list of questions for the facts SQL. */
export function candidatesFor(spec: DashboardSpec): Candidate[] {
  const out: Candidate[] = [];
  const seen = new Set<string>();
  const add = (c: Candidate, id: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    out.push(c);
  };
  const series: InsightKind[] = ['period_change', 'best_period', 'worst_period', 'trend_direction'];
  const shares: InsightKind[] = ['top_category_share', 'concentration_top3'];
  for (const p of spec.panels) {
    // Wording says "Total X" or "The number of rows", so only sums and counts are phrased; other aggregates stay on the chart.
    const additive = 'measure' in p && (p.measure.agg === 'sum' || p.measure.agg === 'count');
    if ((p.kind === 'trend' || p.kind === 'category_time') && additive)
      for (const kind of series as (
        'period_change' | 'best_period' | 'worst_period' | 'trend_direction'
      )[])
        add(
          { kind, date: p.date, grain: p.grain, measure: p.measure },
          `${kind}|${p.date}|${p.grain}|${key(p.measure)}`,
        );
    // A share only makes sense for a total or a count.
    if ((p.kind === 'breakdown' || p.kind === 'top_n' || p.kind === 'category_time') && additive)
      for (const kind of shares as ('top_category_share' | 'concentration_top3')[])
        add(
          { kind, category: p.category, measure: p.measure },
          `${kind}|${p.category}|${key(p.measure)}`,
        );
  }
  const measures: Measure[] = [
    ...spec.kpis.map((k) => k.measure),
    ...spec.panels.flatMap((p) => ('measure' in p ? [p.measure] : [])),
  ];
  for (const m of measures)
    if (m.column !== null && m.agg !== 'count' && m.agg !== 'count_distinct')
      add({ kind: 'outlier_count', column: m.column }, `outlier_count|${m.column}`);
  return out;
}
