// Filter state for the dashboard: pure helpers, so the cross-filter rules are unit-tested without React. One FilterState is
// sent with every `aggregate` call, so every KPI and chart shares the same WHERE (docs/03).
import type { FilterState } from '../../../contracts/dashboard.ts';

export const EMPTY_FILTERS: FilterState = { date_from: null, date_to: null, categories: [] };

/** What a tap on a bar, slice, series or table row selects. Blank and other come from the row's kind, never from its text. */
export type CategoryPick =
  | { kind: 'value'; value: string }
  | { kind: 'blank' }
  /** "Other" of a top-N panel: every row that is not one of the shown values (`blank`: the NULL group is shown, so it is not in Other). */
  | { kind: 'other'; values: string[]; blank: boolean };

export type Chip =
  | { kind: 'date'; from: string | null; to: string | null }
  | { kind: 'category'; column: string; pick: CategoryPick };

type Entry = FilterState['categories'][number];
const entryEmpty = (e: Entry): boolean => e.values.length === 0 && !e.blank && !e.other;
const sameOther = (a: Entry['other'], b: Extract<CategoryPick, { kind: 'other' }>): boolean =>
  !!a &&
  a.blank === b.blank &&
  a.values.length === b.values.length &&
  a.values.every((v, i) => v === b.values[i]);

export const isEmpty = (f: FilterState): boolean =>
  f.date_from === null && f.date_to === null && f.categories.every(entryEmpty);

/** Tap a bar or row: add the pick to its column's filter, or remove it if it is already there. A string is a plain value. */
export function toggleCategory(
  f: FilterState,
  column: string,
  input: string | CategoryPick,
): FilterState {
  const pick: CategoryPick = typeof input === 'string' ? { kind: 'value', value: input } : input;
  const existing = f.categories.find((c) => c.column === column);
  if (!existing) {
    // Two category columns at most: a third replaces the oldest, so the chips stay few and the request stays valid.
    const kept = f.categories.length >= 2 ? f.categories.slice(1) : f.categories;
    return { ...f, categories: [...kept, apply({ column, values: [] }, pick)] };
  }
  const next = apply(existing, pick);
  const categories = f.categories
    .map((c) => (c.column === column ? next : c))
    .filter((c) => !entryEmpty(c));
  return { ...f, categories };
}

/** Add the pick to an entry, or take it out when it is already there. */
function apply(e: Entry, pick: CategoryPick): Entry {
  const { blank, other, ...rest } = e;
  const keep = { ...rest, ...(blank ? { blank } : {}), ...(other ? { other } : {}) };
  switch (pick.kind) {
    case 'value':
      return {
        ...keep,
        values: e.values.includes(pick.value)
          ? e.values.filter((v) => v !== pick.value)
          : [...e.values, pick.value],
      };
    case 'blank':
      return blank
        ? { column: e.column, values: e.values, ...(other ? { other } : {}) }
        : { ...keep, blank: true };
    case 'other':
      return sameOther(other, pick)
        ? { column: e.column, values: e.values, ...(blank ? { blank } : {}) }
        : { ...keep, other: { values: pick.values, blank: pick.blank } };
  }
}

export function setDateRange(f: FilterState, from: string | null, to: string | null): FilterState {
  const [a, b] = from !== null && to !== null && from > to ? [to, from] : [from, to];
  return { ...f, date_from: a || null, date_to: b || null };
}

export function chipsOf(f: FilterState): Chip[] {
  const chips: Chip[] = [];
  if (f.date_from !== null || f.date_to !== null)
    chips.push({ kind: 'date', from: f.date_from, to: f.date_to });
  for (const c of f.categories) {
    for (const value of c.values)
      chips.push({ kind: 'category', column: c.column, pick: { kind: 'value', value } });
    if (c.blank) chips.push({ kind: 'category', column: c.column, pick: { kind: 'blank' } });
    if (c.other)
      chips.push({ kind: 'category', column: c.column, pick: { kind: 'other', ...c.other } });
  }
  return chips;
}

export function removeChip(f: FilterState, chip: Chip): FilterState {
  return chip.kind === 'date'
    ? { ...f, date_from: null, date_to: null }
    : toggleCategory(f, chip.column, chip.pick);
}
