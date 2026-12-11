// Plain-words titles, measure labels and one-sentence summaries for every panel. Pure (text in, text out), so unit-tested.
// The summary is the aria description, the table caption and the visible text under each chart: one sentence, same facts.
import type { Measure, Panel } from '../../../contracts/dashboard.ts';
import { formatBucket, formatCompact, formatNumber } from '../../../charts/format.ts';
import type { ChartLabels, PanelData } from '../../../charts/types.ts';
import { localizeLabel } from '../../../charts/table.ts';
import type { ChartContext } from '../../../charts/types.ts';
import type { Locale } from '../../../locales/index.ts';
import type { DashT } from './strings.ts';

export function measureLabel(m: Measure, t: DashT): string {
  return t(`dash.measure.${m.agg}`, { column: m.column ?? '' });
}

export function chartLabels(t: DashT): ChartLabels {
  return {
    blank: t('dash.label.blank'),
    other: t('dash.label.other'),
    measure: (m) => measureLabel(m, t),
    histogram: { from: t('dash.hist.from'), to: t('dash.hist.to'), count: t('dash.measure.count') },
    box: {
      low: t('dash.box.low'),
      q1: t('dash.box.q1'),
      median: t('dash.box.median'),
      q3: t('dash.box.q3'),
      high: t('dash.box.high'),
      outliers: t('dash.box.outliers'),
    },
  };
}

export function panelTitle(p: Panel, t: DashT): string {
  switch (p.kind) {
    case 'trend':
      return t('dash.panel.trend', {
        measure: measureLabel(p.measure, t),
        grain: t(`dash.grain.${p.grain}`),
      });
    case 'breakdown':
      return t('dash.panel.breakdown', {
        measure: measureLabel(p.measure, t),
        category: p.category,
      });
    case 'top_n':
      return t('dash.panel.top_n', {
        n: p.limit,
        measure: measureLabel(p.measure, t),
        category: p.category,
      });
    case 'category_time':
      return t('dash.panel.category_time', {
        measure: measureLabel(p.measure, t),
        grain: t(`dash.grain.${p.grain}`),
        category: p.category,
      });
    case 'distribution':
      return t('dash.panel.distribution', { column: p.measure.column ?? '' });
    case 'relationship':
      return t('dash.panel.relationship', { x: p.x, y: p.y });
  }
}

const n = (v: unknown) => (typeof v === 'number' ? v : 0);

/** One plain sentence about what the chart shows, written from the same rows the chart and the table use. */
export function summarize(
  p: Panel,
  data: PanelData,
  title: string,
  locale: Locale,
  t: DashT,
  ctx: ChartContext,
): string {
  const f = (v: number) => formatNumber(v, locale);
  const rows = data.rows;
  if (rows.length === 0) return t('dash.summary.empty', { title });
  switch (p.kind) {
    case 'trend': {
      const sorted = [...rows].sort((a, b) => n(b[1]) - n(a[1]));
      const hi = sorted[0] ?? rows[0] ?? [];
      const lo = sorted[sorted.length - 1] ?? hi;
      const at = (r: unknown[]) => formatBucket(String(r[0]), p.grain, locale);
      return t('dash.summary.trend', {
        title,
        n: rows.length,
        first: at(rows[0] ?? []),
        last: at(rows[rows.length - 1] ?? []),
        peak: f(n(hi[1])),
        peakAt: at(hi),
        low: f(n(lo[1])),
        lowAt: at(lo),
      });
    }
    case 'breakdown':
    case 'top_n': {
      const top = rows[0] ?? [];
      const bottom = rows[rows.length - 1] ?? top;
      return t('dash.summary.breakdown', {
        title,
        n: rows.length,
        top: localizeLabel(String(top[0]), ctx),
        topValue: f(n(top[1])),
        bottom: localizeLabel(String(bottom[0]), ctx),
        bottomValue: f(n(bottom[1])),
      });
    }
    case 'category_time': {
      const buckets = new Set(rows.map((r) => String(r[0])));
      const groups = new Set(rows.map((r) => String(r[1])));
      return t('dash.summary.category_time', { title, groups: groups.size, n: buckets.size });
    }
    case 'distribution': {
      if (p.chart === 'histogram') {
        const best = rows.reduce((a, r) => (n(r[2]) > n(a[2]) ? r : a), rows[0] ?? []);
        return t('dash.summary.histogram', {
          title,
          total: f(rows.reduce((s, r) => s + n(r[2]), 0)),
          n: rows.length,
          range: `${formatCompact(n(best[0]), locale)} - ${formatCompact(n(best[1]), locale)}`,
          count: f(n(best[2])),
        });
      }
      const r = rows[0] ?? [];
      return t('dash.summary.boxplot', {
        title,
        median: f(n(r[2])),
        q1: f(n(r[1])),
        q3: f(n(r[3])),
        outliers: f(n(r[5])),
      });
    }
    case 'relationship':
      return t('dash.summary.relationship', { title, n: rows.length });
  }
}
