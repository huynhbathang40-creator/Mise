// Filter state for the dashboard: pure helpers, so the cross-filter rules are unit-tested without React. One FilterState is
// sent with every `aggregate` call, so every KPI and chart shares the same WHERE (docs/03).
import { OTHER_LABEL } from '../../../contracts/dashboard.ts';
import type { FilterState } from '../../../contracts/dashboard.ts';

export const EMPTY_FILTERS: FilterState = { date_from: null, date_to: null, categories: [] };

export type Chip =
  | { kind: 'date'; from: string | null; to: string | null }
  | { kind: 'category'; column: string; value: string };

export const isEmpty = (f: FilterState): boolean =>
  f.date_from === null && f.date_to === null && f.categories.every((c) => c.values.length === 0);

/** Tap a bar or row: add the value to its column's filter, or remove it if it is already there. "Other" is not a value. */
export function toggleCategory(f: FilterState, column: string, value: string): FilterState {
  if (value === OTHER_LABEL) return f;
  const existing = f.categories.find((c) => c.column === column);
  if (!existing) {
    // Two category columns at most: a third replaces the oldest, so the chips stay few and the request stays valid.
    const kept = f.categories.length >= 2 ? f.categories.slice(1) : f.categories;
    return { ...f, categories: [...kept, { column, values: [value] }] };
  }
  const values = existing.values.includes(value)
    ? existing.values.filter((v) => v !== value)
    : [...existing.values, value];
  const categories = f.categories
    .map((c) => (c.column === column ? { column, values } : c))
    .filter((c) => c.values.length > 0);
  return { ...f, categories };
}

export function setDateRange(f: FilterState, from: string | null, to: string | null): FilterState {
  const [a, b] = from !== null && to !== null && from > to ? [to, from] : [from, to];
  return { ...f, date_from: a || null, date_to: b || null };
}

export function chipsOf(f: FilterState): Chip[] {
  const chips: Chip[] = [];
  if (f.date_from !== null || f.date_to !== null)
    chips.push({ kind: 'date', from: f.date_from, to: f.date_to });
  for (const c of f.categories)
    for (const value of c.values) chips.push({ kind: 'category', column: c.column, value });
  return chips;
}

export function removeChip(f: FilterState, chip: Chip): FilterState {
  return chip.kind === 'date'
    ? { ...f, date_from: null, date_to: null }
    : toggleCategory(f, chip.column, chip.value);
}
