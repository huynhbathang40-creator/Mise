// `aggregate` on the real DuckDB-WASM engine: numbers against hand-computed values, one shared WHERE, schema mismatch.
import { describe, expect, it } from 'vitest';
import { aggregateResultSchema, dashboardSpecSchema } from '../../../src/contracts/dashboard.ts';
import type { DashboardSpec, FilterState } from '../../../src/contracts/dashboard.ts';
import { buildDashboardSpec } from '../../../src/charts/autopick.ts';
import { makeEngine, RpcError, toBuffer } from '../../helpers/engine.ts';

const CSV = [
  'Order Date,Region,Customer,Amount,Qty',
  '2026-01-05,North,Ann,100,1',
  '2026-01-20,South,Bob,50,2',
  '2026-02-03,North,Cy,150,3',
  '2026-02-14,Central,Di,80,4',
  '2026-03-01,South,Ed,60,5',
  '2026-03-09,North,,40,6',
  '2026-03-30,East,Fay,30,7',
].join('\n');

async function setup(csv: string = CSV) {
  const e = makeEngine();
  const bytes = new TextEncoder().encode(csv);
  const info = await e.call('inspectFile', { bytes: toBuffer(bytes), file_name: 'f.csv', kind: 'csv' });
  await e.call('loadFile', { bytes: toBuffer(bytes), file_name: 'f.csv', kind: 'csv', delimiter: info.delimiter, encoding: info.encoding, sheet: null, header_row: info.header_row, sample_rows: null });
  return e;
}
const noFilter: FilterState | null = null;
const spec = (over: Partial<DashboardSpec>): DashboardSpec =>
  dashboardSpecSchema.parse({ mise_dashboard: 1, kpis: [], panels: [], filters: { date: 'Order Date', categories: ['Region'] }, ...over });
const sum = { agg: 'sum', column: 'Amount' } as const;

describe('aggregate', () => {
  it('KPIs: sum, count, average, distinct, with SQL text', async () => {
    const e = await setup();
    const r = await e.call('aggregate', {
      spec: spec({ kpis: [
        { id: 'total', measure: sum },
        { id: 'rows', measure: { agg: 'count', column: null } },
        { id: 'avg', measure: { agg: 'avg', column: 'Amount' } },
        { id: 'regions', measure: { agg: 'count_distinct', column: 'Region' } },
      ] }),
      filters: noFilter,
    });
    expect(r.kpis.map((k) => k.value)).toEqual([510, 7, 510 / 7, 4]);
    expect(r.kpis.every((k) => k.previous === null && k.sql.startsWith('SELECT'))).toBe(true);
  });

  it('breakdown is sorted desc; NULL becomes the blank label; top N adds Other with the right sum', async () => {
    const e = await setup();
    const r = await e.call('aggregate', {
      spec: spec({ panels: [
        { id: 'by', kind: 'breakdown', chart: 'bar', measure: sum, category: 'Region' },
        { id: 'top', kind: 'top_n', chart: 'bar', measure: sum, category: 'Customer', limit: 2, other: true },
      ] }),
      filters: noFilter,
    });
    expect(r.panels[0]?.rows).toEqual([['North', 290], ['South', 110], ['Central', 80], ['East', 30]]);
    // Customers: Cy 150, Ann 100, Di 80, Bob 50, Ed 60, (blank) 40, Fay 30. Top 2 = Cy, Ann; Other = 260.
    expect(r.panels[1]?.rows).toEqual([['Cy', 150], ['Ann', 100], [null, 260]]);
    expect(r.panels[1]?.kinds).toEqual(['value', 'value', 'other']);
    expect(r.panels[1]?.sql).toContain('GROUP BY');
  });

  it('a real "Other" and a real "(blank)" stay values, apart from NULL and the Other row; filters follow the flag', async () => {
    const csv = ['Order Date,Customer,Amount', ...[['Other', 10], ['(blank)', 20], ['', 30], ['A', 100], ['B', 90], ['C', 5], ['D', 4]].map(([c, a]) => `2026-01-05,${c},${a}`)].join('\n');
    const e = await setup(csv);
    const s = spec({
      kpis: [{ id: 'total', measure: sum }],
      panels: [
        { id: 'top2', kind: 'top_n', chart: 'bar', measure: sum, category: 'Customer', limit: 2, other: true },
        { id: 'top3', kind: 'top_n', chart: 'bar', measure: sum, category: 'Customer', limit: 3, other: true },
        { id: 'by', kind: 'breakdown', chart: 'bar', measure: sum, category: 'Customer' },
      ],
      filters: { date: 'Order Date', categories: ['Customer'] },
    });
    const run = (categories: FilterState['categories']) => e.call('aggregate', { spec: s, filters: { date_from: null, date_to: null, categories } });
    const r = await run([]);
    expect(r.panels[0]?.rows).toEqual([['A', 100], ['B', 90], [null, 69]]);
    expect(r.panels[0]?.kinds).toEqual(['value', 'value', 'other']);
    // NULL (30) is a top-3 value, so Other is 10 + 20 + 5 + 4.
    expect(r.panels[1]?.rows).toEqual([['A', 100], ['B', 90], [null, 30], [null, 39]]);
    expect(r.panels[1]?.kinds).toEqual(['value', 'value', 'blank', 'other']);
    const by = r.panels[2];
    expect(by?.rows.filter((_, i) => by.kinds?.[i] === 'value').map((x) => x[0])).toContain('Other');
    expect(by?.rows.filter((_, i) => by.kinds?.[i] === 'value').map((x) => x[0])).toContain('(blank)');
    expect(by?.kinds?.filter((k) => k === 'blank')).toHaveLength(1);
    expect(by?.kinds).not.toContain('other');
    // Filters: the value "Other" is 10, the flag blank is NULL (30), the flag other is NOT IN top-N (69, NULL included).
    expect((await run([{ column: 'Customer', values: ['Other'] }])).kpis[0]?.value).toBe(10);
    expect((await run([{ column: 'Customer', values: ['(blank)'] }])).kpis[0]?.value).toBe(20);
    expect((await run([{ column: 'Customer', values: [], blank: true }])).kpis[0]?.value).toBe(30);
    expect((await run([{ column: 'Customer', values: [], other: { values: ['A', 'B'], blank: false } }])).kpis[0]?.value).toBe(69);
    expect((await run([{ column: 'Customer', values: [], other: { values: ['A', 'B', 'C'], blank: true } }])).kpis[0]?.value).toBe(34); // Other, (blank) strings and D
    expect((await run([{ column: 'Customer', values: ['A'], blank: true }])).kpis[0]?.value).toBe(130);
  });

  it('trend buckets by grain and category_time pivots by category', async () => {
    const e = await setup();
    const r = await e.call('aggregate', {
      spec: spec({ panels: [
        { id: 'trend', kind: 'trend', chart: 'line', measure: sum, date: 'Order Date', grain: 'month' },
        { id: 'ct', kind: 'category_time', chart: 'stacked_bar', measure: sum, date: 'Order Date', grain: 'month', category: 'Region' },
      ] }),
      filters: noFilter,
    });
    expect(r.panels[0]?.rows).toEqual([['2026-01-01', 150], ['2026-02-01', 230], ['2026-03-01', 130]]);
    expect(r.panels[1]?.rows).toContainEqual(['2026-02-01', 'Central', 80]);
    expect(r.panels[1]?.rows).toHaveLength(7);
  });

  it('one shared WHERE: a category filter and a date range change every KPI and panel together', async () => {
    const e = await setup();
    const s = spec({
      kpis: [{ id: 'total', measure: sum }],
      panels: [
        { id: 'by', kind: 'breakdown', chart: 'bar', measure: sum, category: 'Region' },
        { id: 'trend', kind: 'trend', chart: 'line', measure: sum, date: 'Order Date', grain: 'month' },
      ],
    });
    const filters: FilterState = { date_from: '2026-02-01', date_to: '2026-03-31', categories: [{ column: 'Region', values: ['North', 'South'] }] };
    const r = await e.call('aggregate', { spec: s, filters });
    expect(r.kpis[0]?.value).toBe(250); // North 150 + 40, South 60
    expect(r.panels[0]?.rows).toEqual([['North', 190], ['South', 60]]);
    expect(r.panels[1]?.rows).toEqual([['2026-02-01', 150], ['2026-03-01', 100]]);
    for (const p of r.panels) expect(p.sql).toContain(`IN ('North', 'South')`);
    // Previous period: Feb 1..Mar 31 is 59 days, so the window is Dec 4 to Jan 31: North 100 + South 50.
    expect(r.kpis[0]?.previous).toBe(150);
    expect(r.kpis[0]?.sql).toContain('previous period');
  });

  it('no delta when the previous window is empty; values are escaped, not interpolated', async () => {
    const e = await setup();
    const s = spec({ kpis: [{ id: 'rows', measure: { agg: 'count', column: null } }] });
    const r = await e.call('aggregate', { spec: s, filters: { date_from: '2026-01-01', date_to: '2026-01-31', categories: [{ column: 'Region', values: [`x') OR 1=1 --`] }] } });
    expect(r.kpis[0]).toMatchObject({ value: 0, previous: null });
    expect(r.kpis[0]?.sql).toContain(`'x'') OR 1=1 --'`);
  });

  it('distribution (histogram, boxplot) and scatter', async () => {
    const e = await setup();
    const r = await e.call('aggregate', {
      spec: spec({ panels: [
        { id: 'h', kind: 'distribution', chart: 'histogram', measure: sum, bins: 4 },
        { id: 'b', kind: 'distribution', chart: 'boxplot', measure: sum, bins: 4 },
        { id: 's', kind: 'relationship', chart: 'scatter', x: 'Amount', y: 'Qty', sample: 5 },
      ] }),
      filters: noFilter,
    });
    const h = r.panels[0]?.rows ?? [];
    expect(h).toHaveLength(4);
    expect(h.reduce((a, row) => a + Number(row[2]), 0)).toBe(7);
    expect(h[0]).toEqual([30, 60, 3]); // width 30: 30, 40, 50 fall in the first bin
    expect(h[3]?.[2]).toBe(1); // the max (150) lands in the last bin, not a fifth one
    const b = r.panels[1]?.rows[0] ?? [];
    expect(b.slice(1, 4)).toEqual([45, 60, 90]); // quartiles of 30,40,50,60,80,100,150
    expect(r.panels[2]?.rows).toHaveLength(5);
  });

  it('a year column works as a time axis', async () => {
    const e = makeEngine();
    const text = 'year,GDP\n2019,1\n2019,2\n2020,5\n';
    const bytes = new TextEncoder().encode(text);
    const info = await e.call('inspectFile', { bytes: toBuffer(bytes), file_name: 'y.csv', kind: 'csv' });
    await e.call('loadFile', { bytes: toBuffer(bytes), file_name: 'y.csv', kind: 'csv', delimiter: info.delimiter, encoding: info.encoding, sheet: null, header_row: info.header_row, sample_rows: null });
    const s = spec({ panels: [{ id: 'trend', kind: 'trend', chart: 'line', measure: { agg: 'sum', column: 'GDP' }, date: 'year', grain: 'year' }], filters: { date: 'year', categories: [] } });
    const r = await e.call('aggregate', { spec: s, filters: null });
    expect(r.panels[0]?.rows).toEqual([['2019-01-01', 3], ['2020-01-01', 5]]);
  });

  it('a column missing from the file is SCHEMA_MISMATCH with the column name, never a value', async () => {
    const e = await setup();
    const s = spec({ kpis: [{ id: 'x', measure: { agg: 'sum', column: 'Nope' } }] });
    await expect(e.call('aggregate', { spec: s, filters: null })).rejects.toSatisfy((err) => err instanceof RpcError && err.error.code === 'SCHEMA_MISMATCH' && JSON.stringify(err.error.details) === '{"columns":["Nope"]}');
  });

  it('the profile-driven spec runs end to end and its result matches the contract', async () => {
    const e = makeEngine();
    const lines = ['Order Date,Region,Customer,Amount'];
    for (let i = 0; i < 40; i++) lines.push(`2026-0${(i % 3) + 1}-${String((i % 27) + 1).padStart(2, '0')},${['N', 'S', 'C', 'E'][i % 4]},c${i},${i * 10 + 0.5}`);
    const bytes = new TextEncoder().encode(lines.join('\n'));
    const info = await e.call('inspectFile', { bytes: toBuffer(bytes), file_name: 'e.csv', kind: 'csv' });
    await e.call('loadFile', { bytes: toBuffer(bytes), file_name: 'e.csv', kind: 'csv', delimiter: info.delimiter, encoding: info.encoding, sheet: null, header_row: info.header_row, sample_rows: null });
    const profile = await e.call('profile', { step: null });
    const s = buildDashboardSpec(profile.columns);
    const r = await e.call('aggregate', { spec: s, filters: null });
    expect(aggregateResultSchema.safeParse(r).success).toBe(true);
    expect(r.panels.map((p) => p.id)).toEqual(s.panels.map((p) => p.id));
    expect(r.kpis[0]?.value).toBe(40 * 0.5 + (10 * (39 * 40)) / 2);
    expect(s.panels.map((p) => p.id)).toEqual(['trend', 'by-1', 'cat-time', 'top-1']);
  });
});
