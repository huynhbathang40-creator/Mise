// The "View as table" model: the same aggregate rows the chart draws, as text. Pure, so it is unit-tested.
import type { Panel } from '../contracts/dashboard.ts';
import type { RowKind } from '../contracts/dashboard.ts';
import { formatBucket, formatNumber } from './format.ts';
import type { ChartContext, PanelData } from './types.ts';

export interface TableModel {
  headers: string[];
  rows: string[][];
  /** Column whose cells can be tapped to filter (breakdown, top N, category x time), else null. */
  filterColumn: number | null;
  /** The raw value behind each row's filter cell (not localized; null for a blank or other row), parallel to `rows`. */
  filterValues: (string | null)[];
  /** What each row's filter cell is (value, blank or other), parallel to `rows`; null when the panel has no filter cell. */
  filterKinds: (RowKind | null)[];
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
        : [
            labels.box.low,
            labels.box.q1,
            labels.box.median,
            labels.box.q3,
            labels.box.high,
            labels.box.outliers,
          ];
  }
}

/** Index of the category cell in a panel's rows, or null when the panel has none. */
export function categoryCell(panel: Panel): number | null {
  return panel.kind === 'breakdown' || panel.kind === 'top_n'
    ? 0
    : panel.kind === 'category_time'
      ? 1
      : null;
}

/**
 * The rows with the category cell written for people: a blank or other row (by its kind, never by its text) gets the
 * reader's word for it. A real value that happens to read the same ("Other", "(blank)") keeps its own text, and the
 * flagged label gets brackets so the two stay apart in a legend, an axis and a table.
 */
export function displayData(panel: Panel, data: PanelData, ctx: ChartContext): PanelData {
  const at = categoryCell(panel);
  if (at === null || !data.kinds) return data;
  const real = new Set(
    data.rows.filter((_, i) => data.kinds?.[i] === 'value').map((r) => String(r[at])),
  );
  const word = (k: RowKind): string => {
    const w = k === 'blank' ? ctx.labels.blank : ctx.labels.other;
    return real.has(w) ? `[${w}]` : w;
  };
  const rows = data.rows.map((r, i) => {
    const k = data.kinds?.[i] ?? 'value';
    return k === 'value' ? r : r.map((v, j) => (j === at ? word(k) : v));
  });
  return { ...data, rows };
}

export function toTable(panel: Panel, raw: PanelData, ctx: ChartContext): TableModel {
  const data = displayData(panel, raw, ctx);
  const grain = panel.kind === 'trend' || panel.kind === 'category_time' ? panel.grain : null;
  const cell = (v: string | number | boolean | null, type: string): string => {
    if (v === null) return '';
    if (typeof v === 'number') return formatNumber(v, ctx.locale);
    if (type === 'date' && grain) return formatBucket(String(v), grain, ctx.locale);
    return String(v);
  };
  const filterColumn = categoryCell(panel);
  return {
    headers: headersFor(panel, data, ctx),
    rows: data.rows.map((r) => r.map((v, i) => cell(v, data.columns[i]?.type ?? 'text'))),
    filterColumn,
    filterValues: raw.rows.map((r) =>
      filterColumn === null ? null : ((r[filterColumn] as string | null) ?? null),
    ),
    filterKinds: raw.rows.map((_, i) =>
      filterColumn === null ? null : (raw.kinds?.[i] ?? 'value'),
    ),
  };
}
