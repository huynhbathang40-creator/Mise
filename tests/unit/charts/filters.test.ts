import { describe, expect, it } from 'vitest';
import { EMPTY_FILTERS, chipsOf, isEmpty, removeChip, setDateRange, toggleCategory } from '../../../src/app/features/dashboard/filters.ts';
import { delta } from '../../../src/app/features/dashboard/KpiCard.tsx';
import { dashboardSpecSchema, filterStateSchema } from '../../../src/contracts/dashboard.ts';
import en from '../../../src/locales/en/dashboard.json';
import vi from '../../../src/locales/vi/dashboard.json';

describe('cross-filter state', () => {
  it('a tap adds a value, a second tap removes it, and the state always satisfies the contract', () => {
    let f = toggleCategory(EMPTY_FILTERS, 'Region', 'North');
    f = toggleCategory(f, 'Region', 'South');
    expect(f.categories).toEqual([{ column: 'Region', values: ['North', 'South'] }]);
    f = toggleCategory(f, 'Region', 'North');
    expect(f.categories).toEqual([{ column: 'Region', values: ['South'] }]);
    expect(filterStateSchema.safeParse(f).success).toBe(true);
    expect(isEmpty(toggleCategory(f, 'Region', 'South'))).toBe(true);
  });
  it('at most two category columns: a third replaces the oldest', () => {
    let f = toggleCategory(EMPTY_FILTERS, 'A', '1');
    f = toggleCategory(f, 'B', '2');
    f = toggleCategory(f, 'C', '3');
    expect(f.categories.map((c) => c.column)).toEqual(['B', 'C']);
  });
  it('a real category called "Other" or "(blank)" is an ordinary value, apart from the blank and other picks', () => {
    let f = toggleCategory(EMPTY_FILTERS, 'Customer', 'Other');
    f = toggleCategory(f, 'Customer', '(blank)');
    expect(f.categories).toEqual([{ column: 'Customer', values: ['Other', '(blank)'] }]);
    f = toggleCategory(f, 'Customer', { kind: 'blank' });
    f = toggleCategory(f, 'Customer', { kind: 'other', values: ['Ann', 'Cy'], blank: false });
    expect(f.categories).toEqual([{ column: 'Customer', values: ['Other', '(blank)'], blank: true, other: { values: ['Ann', 'Cy'], blank: false } }]);
    expect(filterStateSchema.safeParse(f).success).toBe(true);
    expect(chipsOf(f).map((c) => (c.kind === 'category' ? c.pick.kind : c.kind))).toEqual(['value', 'value', 'blank', 'other']);
    f = toggleCategory(f, 'Customer', { kind: 'other', values: ['Ann', 'Cy'], blank: false });
    f = toggleCategory(f, 'Customer', { kind: 'blank' });
    expect(f.categories).toEqual([{ column: 'Customer', values: ['Other', '(blank)'] }]);
    expect(isEmpty(toggleCategory(toggleCategory(EMPTY_FILTERS, 'C', { kind: 'blank' }), 'C', { kind: 'blank' }))).toBe(true);
  });
  it('date range swaps a reversed pair; chips list and remove', () => {
    let f = setDateRange(EMPTY_FILTERS, '2026-03-01', '2026-01-01');
    expect(f).toMatchObject({ date_from: '2026-01-01', date_to: '2026-03-01' });
    f = toggleCategory(f, 'Region', 'North');
    const chips = chipsOf(f);
    expect(chips).toEqual([{ kind: 'date', from: '2026-01-01', to: '2026-03-01' }, { kind: 'category', column: 'Region', pick: { kind: 'value', value: 'North' } }]);
    expect(removeChip(f, chips[0]!)).toMatchObject({ date_from: null, date_to: null });
    expect(removeChip(f, chips[1]!).categories).toEqual([]);
  });
});

describe('KPI delta', () => {
  it('direction with a 0.5 % dead band; none for a missing or zero previous period', () => {
    expect(delta(110, 100)).toEqual({ dir: 'up', fraction: 0.1 });
    expect(delta(90, 100)?.dir).toBe('down');
    expect(delta(100.4, 100)?.dir).toBe('flat');
    expect(delta(5, 0)).toBeNull();
    expect(delta(5, null)).toBeNull();
    expect(delta(null, 5)).toBeNull();
  });
});

describe('dashboard copy', () => {
  it('EN and VI have the same keys and the same {params}', () => {
    expect(Object.keys(vi).sort()).toEqual(Object.keys(en).sort());
    const params = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    for (const k of Object.keys(en) as (keyof typeof en)[]) expect(params(vi[k]), k).toEqual(params(en[k]));
  });
  it('the contract still accepts what auto-pick writes (smoke)', () => {
    expect(dashboardSpecSchema.safeParse({ mise_dashboard: 1, kpis: [], panels: [], filters: { date: null, categories: [] } }).success).toBe(true);
  });
});
