// The "View as table" model: the same aggregate rows the chart draws, as text. Pure, so it is unit-tested.
import type { Panel } from '../contracts/dashboard.ts';
import { BLANK_LABEL, OTHER_LABEL } from '../contracts/dashboard.ts';
import { formatBucket, formatNumber } from './format.ts';
import type { ChartContext, PanelData } from './types.ts';

export interface TableModel {
  headers: string[];
  rows: string[][];
  /** Column whose cells can be tapped to filter (breakdown, top N, category x time), else null. */
  filterColumn: number | null;
  /** The raw value behind each row's filter cell (not localized), parallel to `rows`. */
  filterValues: (string | null)[];
}

export function headersFor(panel: Panel, data: PanelData, ctx: ChartContext): string[] {
  const { labels } = ctx;
  switch (panel.kind) {
    case 'trend':
      return [data.columns[0]?.name ?? '', labels.measure(panel.measure)];
    case 'breakdown':
    case 'top_n':
      return [panel.category, labels.measure(panel.measure)];
    case 'category_time':
      return [panel.date, panel.category, labels.measure(panel.measure)];
    case 'relationship':
      return [panel.x, panel.y];
    case 'distribution':
      return panel.chart === 'histogram'
        ? [labels.histogram.from, labels.histogram.to, labels.histogram.count]
        : [labels.box.low, labels.box.q1, labels.box.median, labels.box.q3, labels.box.high, labels.box.outliers];
  }
}

/** Show the engine's labels for NULL and "everything else" in the reader's language. */
export function localizeLabel(v: string, ctx: ChartContext): string {
  return v === BLANK_LABEL ? ctx.labels.blank : v === OTHER_LABEL ? ctx.labels.other : v;
}

export function toTable(panel: Panel, data: PanelData, ctx: ChartContext): TableModel {
  const grain = panel.kind === 'trend' || panel.kind === 'category_time' ? panel.grain : null;
  const cell = (v: string | number | boolean | null, type: string): string => {
    if (v === null) return '';
    if (typeof v === 'number') return formatNumber(v, ctx.locale);
    if (type === 'date' && grain) return formatBucket(String(v), grain, ctx.locale);
    return localizeLabel(String(v), ctx);
  };
  const filterColumn =
    panel.kind === 'breakdown' || panel.kind === 'top_n' ? 0 : panel.kind === 'category_time' ? 1 : null;
  return {
    headers: headersFor(panel, data, ctx),
    rows: data.rows.map((r) => r.map((v, i) => cell(v, data.columns[i]?.type ?? 'text'))),
    filterColumn,
    filterValues: data.rows.map((r) => (filterColumn === null ? null : (r[filterColumn] as string | null))),
  };
}
