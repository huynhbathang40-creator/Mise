/* eslint-disable no-control-regex -- these tests feed control characters on purpose */
// Star plan, DAX, Tableau, star_schema.md, data dictionary and README emitters: goldens plus lints and properties.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  daxCol,
  daxTable,
  emitMeasuresDax,
  lintDax,
  planMeasures,
} from '../../../../src/gen/dax/index.ts';
import {
  csvCell,
  formatKpi,
  planKpis,
  planStar,
  renderDataDictionary,
  renderReadme,
  renderStarSchemaMd,
  roundDecimalText,
  shiftDecimal,
  slug,
} from '../../../../src/gen/kit/index.ts';
import { emitCalculatedFields, lintTableau, tabField } from '../../../../src/gen/tableau/index.ts';
import { awkwardPlanInput, salesPlanInput } from '../fixtures.ts';

const golden = (name: string) =>
  new URL(`../../../golden/kit/emitters/${name}`, import.meta.url).pathname;

describe('identifier escaping (DAX, Tableau)', () => {
  it('doubles the closing quote or bracket', () => {
    expect(daxTable("Dim Region's")).toBe("'Dim Region''s'");
    expect(daxCol('Amount [VND]')).toBe('[Amount [VND]]]');
    expect(tabField('Region [VN]')).toBe('[Region [VN]]]');
    expect(daxCol('Doanh thu 😀')).toBe('[Doanh thu 😀]');
  });
  it('round-trips and never throws on any name', () => {
    const undax = (s: string) => s.slice(1, -1).replaceAll("''", "'");
    const uncol = (s: string) => s.slice(1, -1).replaceAll(']]', ']');
    const noBreaks = fc
      .string({ unit: 'binary' })
      .filter((s) => !/[\u0000-\u001f\u007f\u0085\u2028\u2029]/.test(s));
    fc.assert(
      fc.property(
        noBreaks,
        (s) => undax(daxTable(s)) === s && uncol(daxCol(s)) === s && uncol(tabField(s)) === s,
      ),
    );
  });
});

describe('star plan', () => {
  it('sales: three dimensions, whole-year dim_date, measures preferred first', () => {
    const p = planStar(salesPlanInput);
    expect(p.factTable).toBe('fact_sales_messy');
    expect(p.dims.map((d) => [d.table, d.key])).toEqual([
      ['dim_customer', 'Customer Key'],
      ['dim_region', 'Region Key'],
      ['dim_product', 'Product Key'],
    ]);
    expect(p.date).toEqual({
      table: 'dim_date',
      column: 'Order Date',
      from: '2026-01-01',
      to: '2026-12-31',
    });
    expect(p.measures).toEqual(['Amount', 'Quantity']);
    expect(p.factColumns).toEqual([
      'Order ID',
      'Order Date',
      'Customer Key',
      'Region Key',
      'Product Key',
      'Quantity',
      'Amount',
      'is_outlier_Amount',
    ]);
  });
  it('awkward names: dependency absorbed, slugs without diacritics, no dim_date clash', () => {
    const p = planStar(awkwardPlanInput);
    expect(p.dims.map((d) => [d.table, d.column, d.attributes])).toEqual([
      ['dim_khu_vuc', 'Khu vực', ['Quốc gia']],
      ['dim_date_2', 'Date', []],
    ]);
    expect(p.date).toBeNull();
  });
  it('no dimension: the flat table is the fact', () => {
    const p = planStar({
      ...salesPlanInput,
      dependents: [],
      columns: salesPlanInput.columns.filter((c) => c.semantic !== 'category'),
    });
    expect(p.star).toBe(false);
    expect(p.factTable).toBe('clean_sales_messy');
  });
  it('slugs are file-safe', () => {
    fc.assert(fc.property(fc.string(), (s) => /^[a-z0-9_]{1,56}$/.test(slug(s, 'x'))));
    expect(slug('Khu vực Đông', 'x')).toBe('khu_vuc_dong');
  });
});

describe('DAX', () => {
  it('sales measures.dax golden and lint clean', async () => {
    const p = planStar(salesPlanInput);
    const { measures, text } = emitMeasuresDax(p);
    expect(lintDax(measures, p)).toEqual([]);
    expect(text).not.toMatch(/\s\/\s/);
    await expect(text).toMatchFileSnapshot(golden('sales_measures.dax'));
  });
  it('awkward measures.dax golden: a measure never equals a column name', async () => {
    const p = planStar(awkwardPlanInput);
    const { measures, text } = emitMeasuresDax(p);
    expect(measures.map((m) => m.name)).toContain('Total Doanh thu (VND) 2');
    await expect(text).toMatchFileSnapshot(golden('awkward_measures.dax'));
  });
  it('lint catches unknown tables, columns, measures, functions, / and unbalanced parens', () => {
    const p = planStar(salesPlanInput);
    const good = planMeasures(p)[1]!;
    const bad = (expr: string) => lintDax([...planMeasures(p), { ...good, name: 'X', expr }], p);
    expect(bad("SUM ( 'nope'[Amount] )")).toEqual(
      expect.arrayContaining([expect.stringContaining('unknown table')]),
    );
    expect(bad("SUM ( 'fact_sales_messy'[Nope] )")).toEqual(
      expect.arrayContaining([expect.stringContaining('unknown column')]),
    );
    expect(bad('[Nope] + 1')).toEqual(
      expect.arrayContaining([expect.stringContaining('unknown measure')]),
    );
    expect(bad("SUMX ( 'fact_sales_messy', 1 )")).toEqual(
      expect.arrayContaining([expect.stringContaining('unknown function SUMX')]),
    );
    expect(bad('[Rows] / 2')).toEqual(expect.arrayContaining([expect.stringContaining('DIVIDE')]));
    expect(bad('DIVIDE ( [Rows], 2')).toEqual(
      expect.arrayContaining([expect.stringContaining('unbalanced (')]),
    );
  });
});

describe('Tableau', () => {
  const steps = [
    { id: 's9', op: 'flag_outliers', column: 'Amount', method: 'iqr', k: 1.5, recompute: true },
  ] as const;
  it('sales calculated_fields.md golden and lint clean', async () => {
    const p = planStar(salesPlanInput);
    const { fields, text } = emitCalculatedFields(p, [...steps]);
    expect(lintTableau(fields, p)).toEqual([]);
    expect(fields.filter((f) => f.kind === 'table_calc').every((f) => f.computeUsing)).toBe(true);
    expect(text).toContain('SUM([Amount]) / MIN({FIXED : SUM([Amount])})');
    await expect(text).toMatchFileSnapshot(golden('sales_calculated_fields.md'));
  });
  it('awkward calculated_fields.md golden', async () => {
    const p = planStar(awkwardPlanInput);
    await expect(emitCalculatedFields(p).text).toMatchFileSnapshot(
      golden('awkward_calculated_fields.md'),
    );
  });
  it('lint rejects ATTR or a table calc inside an LOD and a table calc without Compute using', () => {
    const p = planStar(salesPlanInput);
    const f = (formula: string, kind: 'lod' | 'table_calc' = 'lod') => ({
      name: 'bad',
      kind,
      formula,
      description: { en: '', vi: '' },
      computeUsing: null,
    });
    expect(lintTableau([f('{ FIXED [Region] : ATTR([Amount]) }')], p)).toEqual(
      expect.arrayContaining([expect.stringContaining('ATTR')]),
    );
    expect(lintTableau([f('{ FIXED : LOOKUP(SUM([Amount]), -1) }')], p)).toEqual(
      expect.arrayContaining([expect.stringContaining('table calc inside')]),
    );
    expect(lintTableau([f('LOOKUP(SUM([Amount]), -1)', 'table_calc')], p)).toEqual(
      expect.arrayContaining([expect.stringContaining('Compute using')]),
    );
    expect(lintTableau([f('SUM([Nope])')], p)).toEqual(
      expect.arrayContaining([expect.stringContaining('unknown field')]),
    );
  });
});

describe('schema files', () => {
  it('star_schema.md golden (Mermaid, relationships, mark as date table)', async () => {
    const text = renderStarSchemaMd(planStar(salesPlanInput));
    expect(text).toContain('erDiagram');
    expect(text).toContain('Mark dim_date as date table');
    await expect(text).toMatchFileSnapshot(golden('sales_star_schema.md'));
  });
  it('awkward star_schema.md golden', async () => {
    await expect(renderStarSchemaMd(planStar(awkwardPlanInput))).toMatchFileSnapshot(
      golden('awkward_star_schema.md'),
    );
  });
  it('data dictionary golden: CSV quoting, formula guard on text examples, exact null percent', async () => {
    const text = renderDataDictionary(planStar(awkwardPlanInput));
    expect(text).toContain("'=cmd");
    expect(text).toContain('"x, ""y"""');
    expect(text).toContain(',10.0,');
    await expect(text).toMatchFileSnapshot(golden('awkward_data_dictionary.csv'));
    expect(csvCell(' a')).toBe('" a"');
  });
});

describe('number formatting (no toLocaleString, half away from zero)', () => {
  it('rounds decimal text exactly', () => {
    expect(roundDecimalText('1.005000', 2)).toBe('1.01');
    expect(roundDecimalText('-0.004', 2)).toBe('0.00');
    expect(roundDecimalText('999.995', 2)).toBe('1000.00');
    expect(roundDecimalText('10281.750000', 0)).toBe('10282');
    expect(formatKpi('10281.750000', '#,0.00')).toBe('10,281.75');
    expect(formatKpi('1234567', '#,0')).toBe('1,234,567');
    expect(formatKpi('0.97834999', '0.0%')).toBe('97.8%');
    expect(formatKpi('-0.33333333', '0.0%')).toBe('-33.3%');
    expect(formatKpi(null, '#,0')).toBe('(blank)');
    expect(shiftDecimal('0.5', 2)).toBe('50');
  });
});

describe('README', () => {
  it('golden with expected KPI values passed in', async () => {
    const plan = planStar(salesPlanInput);
    const kpis = planKpis(plan, planMeasures(plan));
    expect(kpis.map((k) => k.id)).toEqual([
      'rows',
      'total_1',
      'total_2',
      'yoy_1',
      'share_1',
      'distinct_1',
    ]);
    const text = renderReadme({
      recipeName: 'sales_messy',
      created: '2026-12-11T09:00:00Z',
      plan,
      files: [
        'README.txt',
        'data/clean_sales_messy.csv',
        'data/fact_sales_messy.csv',
        'data/dim_date.csv',
        'powerbi/measures.dax',
      ],
      kpis: [
        {
          label: 'Rows',
          value: '14',
          checkEn: 'Card with [Rows], no filter',
          checkVi: 'Thẻ (Card) với [Rows], không lọc',
        },
      ],
      bigNumberColumns: ['Amount'],
      rowsByPath: { 'data/clean_sales_messy.csv': 14 },
    });
    expect(text).toContain('== Tiếng Việt ==');
    await expect(text).toMatchFileSnapshot(golden('sales_README.txt'));
  });
});
