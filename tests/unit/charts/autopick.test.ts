// One test per auto-pick rule (docs/03, skill chart-selection-dashboard), on fixture schemas. No engine, no AI.
import { describe, expect, it } from 'vitest';
import { buildDashboardSpec, isPartToWhole, pickGrain, pickKeyCategories, pickPrimaryDate, pickPrimaryMeasure, pickTopNColumn } from '../../../src/charts/autopick.ts';
import type { PickColumn } from '../../../src/charts/autopick.ts';
import { dashboardSpecSchema } from '../../../src/contracts/dashboard.ts';

const col = (name: string, semantic_type: PickColumn['semantic_type'], over: Partial<PickColumn> = {}): PickColumn => ({
  name, semantic_type, distinct_approx: 10, count: 1000, missing: 0, mean: null, min: null, max: null, ...over,
});
const measure = (name: string, mean: number, over: Partial<PickColumn> = {}) => col(name, 'measure', { mean, distinct_approx: 900, min: '0', max: '9999', ...over });
const date = (name = 'Order Date', over: Partial<PickColumn> = {}) => col(name, 'date', { distinct_approx: 300, min: '2025-01-01', max: '2026-06-30', ...over });
const kinds = (cols: PickColumn[]) => buildDashboardSpec(cols).panels.map((p) => p.kind);

describe('primary measure', () => {
  it('prefers a name like revenue|sales|amount|doanh thu|value over a larger sum', () => {
    expect(pickPrimaryMeasure([measure('Quantity', 9000), measure('Doanh thu', 5)])?.name).toBe('Doanh thu');
    expect(pickPrimaryMeasure([measure('Quantity', 9000), measure('Net Sales', 5)])?.name).toBe('Net Sales');
  });
  it('otherwise takes the highest sum, then the fewest nulls', () => {
    expect(pickPrimaryMeasure([measure('A', 1), measure('B', 3)])?.name).toBe('B');
    expect(pickPrimaryMeasure([measure('A', 2, { missing: 100 }), measure('B', 2.2, { missing: 0 })])?.name).toBe('B');
    expect(pickPrimaryMeasure([measure('A', 2), measure('B', 2, { missing: 5 })])?.name).toBe('A');
  });
  it('is null with no measure', () => expect(pickPrimaryMeasure([])).toBeNull());
});

describe('primary date and grain', () => {
  it('a date beats a year column; a year column is a time axis when it is the only one', () => {
    expect(pickPrimaryDate([col('year', 'year'), date()])?.name).toBe('Order Date');
    expect(pickPrimaryDate([col('year', 'year', { min: '2000', max: '2024' })])?.name).toBe('year');
    expect(pickPrimaryDate([col('Region', 'category')])).toBeNull();
  });
  it('the grain keeps the trend within 60 buckets', () => {
    const g = (min: string, max: string) => pickGrain({ semantic_type: 'date', min, max });
    expect(g('2026-01-01', '2026-02-15')).toBe('day'); // 46 days
    expect(g('2026-01-01', '2026-12-31')).toBe('week'); // 52 weeks
    expect(g('2022-01-01', '2026-12-31')).toBe('month'); // 60 months
    expect(g('2013-01-01', '2026-12-31')).toBe('quarter'); // 56 quarters
    expect(g('1990-01-01', '2026-12-31')).toBe('year');
    expect(pickGrain({ semantic_type: 'year', min: '2000', max: '2020' })).toBe('year');
  });
});

describe('key categories', () => {
  it('takes cardinality 3 to 12, fewest nulls first, at most 2', () => {
    const picked = pickKeyCategories([
      col('Two', 'category', { distinct_approx: 2 }),
      col('Wide', 'category', { distinct_approx: 13 }),
      col('Gappy', 'category', { distinct_approx: 5, missing: 50 }),
      col('Clean5', 'category', { distinct_approx: 5 }),
      col('Clean4', 'category', { distinct_approx: 4 }),
      col('Clean8', 'category', { distinct_approx: 8 }),
    ]);
    expect(picked.map((c) => c.name)).toEqual(['Clean4', 'Clean5']);
  });
  it('geo counts as a category in v1', () => expect(pickKeyCategories([col('Country', 'geo', { distinct_approx: 7 })])).toHaveLength(1));
});

describe('panels', () => {
  const sales = [date(), col('Region', 'category', { distinct_approx: 4 }), col('Channel', 'category', { distinct_approx: 9 }), col('Customer', 'high_card_text', { distinct_approx: 400 }), col('Order ID', 'id', { distinct_approx: 1000 }), measure('Amount', 5000)];

  it('KPI cards: 2 to 4, always; total, rows, average, then a distinct count', () => {
    const spec = buildDashboardSpec(sales);
    expect(spec.kpis.map((k) => k.id)).toEqual(['total', 'rows', 'average', 'distinct']);
    expect(spec.kpis[3]?.measure).toEqual({ agg: 'count_distinct', column: 'Region' });
    expect(buildDashboardSpec([col('Branch', 'category', { distinct_approx: 6 })]).kpis.length).toBeGreaterThanOrEqual(1);
    expect(buildDashboardSpec([measure('A', 1), measure('B', 2)]).kpis.map((k) => k.id)).toEqual(['total', 'rows', 'average', 'second']);
  });
  it('trend: date + measure, line, at the picked grain', () => {
    const t = buildDashboardSpec(sales).panels[0];
    expect(t).toMatchObject({ kind: 'trend', chart: 'line', date: 'Order Date', grain: 'month', measure: { agg: 'sum', column: 'Amount' } });
  });
  it('breakdown: one per key category, donut only for at most 5 parts of a non-negative sum', () => {
    const by = buildDashboardSpec(sales).panels.filter((p) => p.kind === 'breakdown');
    expect(by.map((p) => [p.kind === 'breakdown' && p.category, p.kind === 'breakdown' && p.chart])).toEqual([['Region', 'donut'], ['Channel', 'bar']]);
    const negative = buildDashboardSpec([col('Region', 'category', { distinct_approx: 4 }), measure('Profit', 10, { min: '-50' })]);
    expect(negative.panels.find((p) => p.kind === 'breakdown')).toMatchObject({ chart: 'bar' });
    expect(isPartToWhole(measure('P', 1, { min: '-1' }))).toBe(false);
  });
  it('category x time: date + a category of at most 6; stacked bar for non-negative sums, else multi-line', () => {
    expect(buildDashboardSpec(sales).panels.find((p) => p.kind === 'category_time')).toMatchObject({ chart: 'stacked_bar', category: 'Region' });
    const neg = buildDashboardSpec([date(), col('Region', 'category', { distinct_approx: 4 }), measure('Profit', 10, { min: '-50' })]);
    expect(neg.panels.find((p) => p.kind === 'category_time')).toMatchObject({ chart: 'multi_line' });
    expect(kinds([date(), col('Channel', 'category', { distinct_approx: 9 }), measure('Amount', 1)])).not.toContain('category_time');
  });
  it('top N: high-cardinality text, top 10 + Other; a 13 to 50 value category too (extension of docs/03)', () => {
    expect(buildDashboardSpec(sales).panels.find((p) => p.kind === 'top_n')).toMatchObject({ category: 'Customer', limit: 10, other: true });
    expect(pickTopNColumn([col('Wide', 'category', { distinct_approx: 30 }), col('Key', 'category', { distinct_approx: 5 })])?.name).toBe('Wide');
    expect(pickTopNColumn([col('Key', 'category', { distinct_approx: 5 })])).toBeNull();
  });
  it('distribution: a measure and no date gives a histogram; with a date it does not', () => {
    expect(kinds([measure('Amount', 5)])).toEqual(['distribution']);
    expect(kinds([date(), measure('Amount', 5)])).toEqual(['trend']);
  });
  it('relationship: two measures give a scatter, sampled to at most 5,000', () => {
    const spec = buildDashboardSpec([measure('Price', 10), measure('Qty', 2)]);
    expect(spec.panels.find((p) => p.kind === 'relationship')).toMatchObject({ x: 'Price', y: 'Qty', sample: 5000 });
  });
  it('no measure: a count per category (bars of COUNT(*)), even for a wide category', () => {
    const spec = buildDashboardSpec([col('Branch', 'category', { distinct_approx: 6 }), col('Status', 'boolean', { distinct_approx: 2 })]);
    expect(spec.panels).toEqual([{ id: 'by-1', kind: 'breakdown', chart: 'bar', measure: { agg: 'count', column: null }, category: 'Branch' }]);
    expect(buildDashboardSpec([col('Wide', 'category', { distinct_approx: 40 })]).panels[0]).toMatchObject({ kind: 'top_n', measure: { agg: 'count', column: null } });
    expect(buildDashboardSpec([col('Two', 'category', { distinct_approx: 2 })]).panels[0]).toMatchObject({ kind: 'breakdown', category: 'Two' });
  });
  it('year column: a yearly trend on the year axis, never a measure', () => {
    const spec = buildDashboardSpec([col('year', 'year', { min: '2000', max: '2024', distinct_approx: 25 }), measure('GDP', 100)]);
    expect(spec.panels[0]).toMatchObject({ kind: 'trend', date: 'year', grain: 'year' });
    expect(spec.filters.date).toBe('year');
  });
  it('ids are excluded from charts', () => {
    const spec = buildDashboardSpec([col('Order ID', 'id', { distinct_approx: 1000 }), measure('Amount', 5)]);
    expect(JSON.stringify(spec)).not.toContain('Order ID');
  });
  it('filters: the date column and the key categories', () => {
    expect(buildDashboardSpec(sales).filters).toEqual({ date: 'Order Date', categories: ['Region', 'Channel'] });
  });
  it('is deterministic, valid against the contract, and survives an empty or all-id file', () => {
    expect(buildDashboardSpec(sales)).toEqual(buildDashboardSpec([...sales].reverse().sort((a, b) => sales.indexOf(a) - sales.indexOf(b))));
    expect(dashboardSpecSchema.safeParse(buildDashboardSpec(sales)).success).toBe(true);
    expect(buildDashboardSpec([])).toMatchObject({ kpis: [{ id: 'rows' }], panels: [] });
    expect(buildDashboardSpec([col('Order ID', 'id')]).panels).toEqual([]);
  });
});
