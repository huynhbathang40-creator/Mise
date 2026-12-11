// Option builders, table model, number/date text and titles: pure functions, no browser needed.
import { describe, expect, it } from 'vitest';
import { bucketRange, formatBucket, formatCompact, formatNumber } from '../../../src/charts/format.ts';
import { buildOption, chartHeight, pivot } from '../../../src/charts/options.ts';
import { toTable } from '../../../src/charts/table.ts';
import type { ChartContext, PanelData } from '../../../src/charts/types.ts';
import type { Panel } from '../../../src/contracts/dashboard.ts';
import { chartLabels, measureLabel, panelTitle, summarize } from '../../../src/app/features/dashboard/titles.ts';
import { makeT } from '../../../src/app/features/dashboard/strings.ts';

const t = makeT('en');
const ctx = (over: Partial<ChartContext> = {}): ChartContext => ({ locale: 'en', labels: chartLabels(t), summary: 'A summary.', reducedMotion: false, ...over });
const sum = { agg: 'sum', column: 'Amount' } as const;
const data = (columns: PanelData['columns'], rows: PanelData['rows']): PanelData => ({ id: 'p', columns, rows, sql: 'SELECT 1' });
const cols = (...types: PanelData['columns'][number]['type'][]) => types.map((type, i) => ({ name: `c${i}`, type }));

// Options are untyped trees; the tests look inside them.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Opt = Record<string, any>;
const build = (p: Panel, d: PanelData, c: ChartContext = ctx()) => buildOption(p, d, c) as Opt;

const breakdown: Panel = { id: 'by-1', kind: 'breakdown', chart: 'bar', measure: sum, category: 'Region' };
const breakdownData: PanelData = { ...data(cols('text', 'number'), [['North', 1200], ['South', 850], [null, 10]]), kinds: ['value', 'value', 'blank'] };

describe('every option is accessible and reads only the aggregate rows', () => {
  const panels: [Panel, PanelData][] = [
    [breakdown, breakdownData],
    [{ ...breakdown, chart: 'donut' }, breakdownData],
    [{ id: 'top-1', kind: 'top_n', chart: 'bar', measure: sum, category: 'Customer', limit: 10, other: true }, { ...data(cols('text', 'number'), [['Ann', 5], [null, 2]]), kinds: ['value', 'other'] }],
    [{ id: 'trend', kind: 'trend', chart: 'area', measure: sum, date: 'D', grain: 'month' }, data(cols('date', 'number'), [['2026-01-01', 1], ['2026-02-01', 2]])],
    [{ id: 'ct', kind: 'category_time', chart: 'stacked_bar', measure: sum, date: 'D', grain: 'month', category: 'Region' }, data(cols('date', 'text', 'number'), [['2026-01-01', 'N', 1], ['2026-01-01', 'S', 2], ['2026-02-01', 'N', 3]])],
    [{ id: 'h', kind: 'distribution', chart: 'histogram', measure: sum, bins: 2 }, data(cols('number', 'number', 'number'), [[0, 5, 3], [5, 10, 4]])],
    [{ id: 'b', kind: 'distribution', chart: 'boxplot', measure: sum, bins: 2 }, data(cols('number', 'number', 'number', 'number', 'number', 'number'), [[1, 2, 3, 4, 5, 0]])],
    [{ id: 'r', kind: 'relationship', chart: 'scatter', x: 'A', y: 'B', sample: 10 }, data(cols('number', 'number'), [[1, 2], [3, 4]])],
  ];
  it.each(panels.map((p) => [p[0].kind + ':' + ('chart' in p[0] ? p[0].chart : ''), p] as const))('%s: aria + decal + description, tooltip confined', (_n, [panel, d]) => {
    const o = build(panel, d);
    expect(o.aria).toEqual({ enabled: true, label: { description: 'A summary.' }, decal: { show: true } });
    expect(o.tooltip.confine).toBe(true);
    expect(o.animation).toBe(true);
    expect(build(panel, d, ctx({ reducedMotion: true })).animation).toBe(false);
  });
  it('breakdown bars: largest on top, rows are the dataset, labels localized', () => {
    const o = build(breakdown, breakdownData);
    expect(o.dataset.source).toEqual([['North', 1200], ['South', 850], ['(blank)', 10]]);
    expect(o.yAxis.inverse).toBe(true);
    expect(build(breakdown, breakdownData, ctx({ labels: { ...chartLabels(makeT('vi')) } })).dataset.source[2][0]).toBe('(trống)');
  });
  it('a real "Other" or "(blank)" stays a value; the flagged rows get bracketed words so the two never merge', () => {
    const d: PanelData = { ...data(cols('text', 'number'), [['Other', 9], ['(blank)', 8], [null, 7], [null, 6]]), kinds: ['value', 'value', 'blank', 'other'] };
    const top: Panel = { id: 'top-1', kind: 'top_n', chart: 'bar', measure: sum, category: 'Customer', limit: 3, other: true };
    expect(build(top, d).dataset.source.map((r: unknown[]) => r[0])).toEqual(['Other', '(blank)', '[(blank)]', '[Other]']);
    const m = toTable(top, d, ctx());
    expect(m.rows.map((r) => r[0])).toEqual(['Other', '(blank)', '[(blank)]', '[Other]']);
    expect(m.filterKinds).toEqual(['value', 'value', 'blank', 'other']);
    expect(m.filterValues).toEqual(['Other', '(blank)', null, null]);
  });
  it('a long trend gets pinch/drag zoom and a slider; a short one does not', () => {
    const trend: Panel = { id: 'trend', kind: 'trend', chart: 'line', measure: sum, date: 'D', grain: 'day' };
    const long = data(cols('date', 'number'), Array.from({ length: 30 }, (_, i) => [`2026-01-${String(i + 1).padStart(2, '0')}`, i]));
    expect(build(trend, long, ctx()).dataZoom.map((z: { type: string }) => z.type)).toEqual(['inside', 'slider']);
    expect(build(trend, data(cols('date', 'number'), [['2026-01-01', 1]]), ctx()).dataZoom).toEqual([]);
  });
  it('category x time pivots rows into one series per category; stacked bars stack, lines do not', () => {
    const [panel, d] = panels[4] as [Panel, PanelData];
    expect(pivot(d)).toEqual({ buckets: ['2026-01-01', '2026-02-01'], categories: ['N', 'S'], matrix: [[1, 2], [3, null]] });
    const o = build(panel, d, ctx());
    expect(o.series.map((s: { type: string; stack?: string }) => [s.type, s.stack])).toEqual([['bar', 'total'], ['bar', 'total']]);
    const lines = build({ ...(panel as Extract<Panel, { kind: 'category_time' }>), chart: 'multi_line' }, d, ctx());
    expect(lines.series[0].type).toBe('line');
  });
  it('bars grow with their rows so labels stay readable', () => {
    expect(chartHeight(breakdown, data(cols('text', 'number'), Array.from({ length: 12 }, (_, i) => [`c${i}`, i])))).toBe(12 * 34 + 48);
  });
});

describe('View as table is the same data as the chart', () => {
  it('formats numbers, labels NULL and Other in the reader language, and marks the filter column', () => {
    const m = toTable(breakdown, breakdownData, ctx());
    expect(m.headers).toEqual(['Region', 'Total Amount']);
    expect(m.rows).toEqual([['North', '1,200'], ['South', '850'], ['(blank)', '10']]);
    expect(m.filterColumn).toBe(0);
    expect(m.filterValues).toEqual(['North', 'South', null]);
    expect(m.filterKinds).toEqual(['value', 'value', 'blank']);
    const vi = toTable(breakdown, breakdownData, ctx({ locale: 'vi', labels: chartLabels(makeT('vi')) }));
    expect(vi.rows[0]).toEqual(['North', '1.200']);
    expect(vi.rows[2]?.[0]).toBe('(trống)');
    expect(vi.headers[1]).toBe('Tổng Amount');
  });
  it('trend dates use the grain; scatter has no filter column', () => {
    const trend: Panel = { id: 'trend', kind: 'trend', chart: 'line', measure: sum, date: 'Order Date', grain: 'quarter' };
    expect(toTable(trend, data(cols('date', 'number'), [['2026-04-01', 5]]), ctx()).rows).toEqual([['Q2 2026', '5']]);
    const sc = toTable({ id: 'r', kind: 'relationship', chart: 'scatter', x: 'A', y: 'B', sample: 5 }, data(cols('number', 'number'), [[1, 2]]), ctx());
    expect(sc.filterColumn).toBeNull();
    expect(sc.headers).toEqual(['A', 'B']);
  });
});

describe('numbers and dates use Intl for the locale', () => {
  it('formats', () => {
    expect(formatNumber(1234.5, 'en')).toBe('1,234.5');
    expect(formatNumber(1234.5, 'vi')).toBe('1.234,5');
    expect(formatCompact(1_200_000, 'en')).toBe('1.2M');
    expect(formatBucket('2026-03-01', 'month', 'en')).toBe('Mar 2026');
    expect(formatBucket('2026-03-01', 'year', 'en')).toBe('2026');
    expect(formatBucket('2026-03-31', 'day', 'en')).toBe('Mar 31, 2026');
  });
  it('a bucket covers its inclusive range (for tap-to-filter)', () => {
    expect(bucketRange('2026-02-01', 'month')).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(bucketRange('2026-04-01', 'quarter')).toEqual({ from: '2026-04-01', to: '2026-06-30' });
    expect(bucketRange('2026-01-05', 'week')).toEqual({ from: '2026-01-05', to: '2026-01-11' });
    expect(bucketRange('2026-01-01', 'year')).toEqual({ from: '2026-01-01', to: '2026-12-31' });
    expect(bucketRange('2024-02-01', 'month')?.to).toBe('2024-02-29');
  });
});

describe('titles and summaries are plain words', () => {
  it('titles', () => {
    expect(panelTitle(breakdown, t)).toBe('Total Amount by Region');
    expect(panelTitle({ id: 't', kind: 'trend', chart: 'line', measure: sum, date: 'D', grain: 'month' }, t)).toBe('Total Amount per month');
    expect(panelTitle(breakdown, makeT('vi'))).toBe('Tổng Amount theo Region');
    expect(measureLabel({ agg: 'count', column: null }, t)).toBe('Rows');
  });
  it('summary names the largest and smallest, and the empty case', () => {
    const c = ctx();
    expect(summarize(breakdown, breakdownData, 'T', 'en', t, c)).toBe('T. 3 groups. Largest: North (1,200). Smallest: (blank) (10).');
    expect(summarize(breakdown, data(cols('text', 'number'), []), 'T', 'en', t, c)).toBe('T. No rows match these filters.');
  });
});
