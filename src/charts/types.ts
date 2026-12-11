import type { Measure } from '../contracts/dashboard.ts';
import type { AggregateResult } from '../contracts/dashboard.ts';
import type { ChartLocale } from './format.ts';

/** One panel's aggregate rows, exactly as the engine returned them. */
export type PanelData = AggregateResult['panels'][number];

/** Words the chart needs, supplied by the app (src/charts imports no locale files). */
export interface ChartLabels {
  blank: string;
  other: string;
  /** "Total Amount", "Average Amount", "Rows". */
  measure(m: Measure): string;
  histogram: { from: string; to: string; count: string };
  box: { low: string; q1: string; median: string; q3: string; high: string; outliers: string };
}

export interface ChartContext {
  locale: ChartLocale;
  labels: ChartLabels;
  /** One plain sentence, also the "View as table" caption and the aria description. */
  summary: string;
  reducedMotion: boolean;
}
