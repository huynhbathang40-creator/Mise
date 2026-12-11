// SQL expressions for insight facts (docs/05 step 1). Same typing rules as `aggregate` (text numbers read leniently, a
// `year` column as 1 January), kept here so this folder does not depend on another owner's file. Pure functions.
import type { Grain, Measure } from '../../contracts/dashboard.ts';
import { lit, q } from '../../gen/sql/index.ts';
import type { ColMeta } from '../session.ts';

const DATE_TYPE = /^(DATE|TIMESTAMP)/;
const INT_LIKE = /^(U?(TINY|SMALL|BIG|HUGE)?INT(EGER)?|DECIMAL|DOUBLE|FLOAT|REAL)/;

export const isDateType = (c: ColMeta) => DATE_TYPE.test(c.type);

/** A numeric (DOUBLE) expression for a column, or null when the column cannot be a number (a date). */
export function numExpr(c: ColMeta): string | null {
  if (DATE_TYPE.test(c.type)) return null;
  if (c.type === 'VARCHAR') return `TRY_CAST(${q(c.name)} AS DOUBLE)`;
  if (c.type === 'BOOLEAN') return `${q(c.name)}::INTEGER::DOUBLE`;
  return `${q(c.name)}::DOUBLE`;
}

/** A DATE expression for a column. */
export function dateExpr(c: ColMeta): string {
  if (c.type === 'DATE') return q(c.name);
  if (DATE_TYPE.test(c.type)) return `${q(c.name)}::DATE`;
  if (INT_LIKE.test(c.type))
    return `(CASE WHEN ${q(c.name)}::DOUBLE BETWEEN 1 AND 9999 THEN make_date(floor(${q(c.name)}::DOUBLE)::INTEGER, 1, 1) END)`;
  return `COALESCE(TRY_CAST(${q(c.name)} AS DATE), CASE WHEN regexp_full_match(${q(c.name)}, '\\s*[0-9]{4}\\s*') THEN make_date(TRY_CAST(${q(c.name)} AS INTEGER), 1, 1) END)`;
}

/** The measure as an aggregate expression over the raw rows (one number per group), or null when it cannot be built. */
export function measureExpr(m: Measure, byName: ReadonlyMap<string, ColMeta>): string | null {
  if (m.agg === 'count') return 'count(*)::DOUBLE';
  const c = m.column === null ? undefined : byName.get(m.column);
  if (!c) return null;
  if (m.agg === 'count_distinct') return `count(DISTINCT ${q(c.name)})::DOUBLE`;
  const n = numExpr(c);
  return n === null ? null : `${m.agg}(${n})::DOUBLE`;
}

const STEP: Record<Grain, string> = {
  day: 'INTERVAL 1 DAY',
  week: 'INTERVAL 7 DAY',
  month: 'INTERVAL 1 MONTH',
  quarter: 'INTERVAL 3 MONTH',
  year: 'INTERVAL 1 YEAR',
};

/** `p` is a bucket start (DATE). The bucket is complete when its last day is not after the last date in the data. */
export const bucketEnd = (p: string, grain: Grain) => `((${p} + ${STEP[grain]})::DATE - 1)`;

/** ISO period label for a bucket start `p` (matches `period` in src/contracts/insight.ts). */
export function periodLabel(p: string, grain: Grain): string {
  switch (grain) {
    case 'day':
      return `strftime(${p}, '%Y-%m-%d')`;
    case 'week':
      return `printf('%04d-W%02d', isoyear(${p}), weekofyear(${p}))`;
    case 'month':
      return `strftime(${p}, '%Y-%m')`;
    case 'quarter':
      return `(strftime(${p}, '%Y') || '-Q' || quarter(${p})::VARCHAR)`;
    case 'year':
      return `strftime(${p}, '%Y')`;
  }
}

/** Is the column name an identifier (docs data-quality skill: a token `id`, `ids`, `code`, `sku`, `key` or `mã`)? */
export function nameLooksLikeId(name: string): boolean {
  const spaced = name.replace(/([a-z\p{Ll}])(\p{Lu})/gu, '$1 $2');
  return spaced
    .toLowerCase()
    .split(/[^\p{L}]+/u)
    .some((t) => ['id', 'ids', 'code', 'sku', 'key', 'mã'].includes(t));
}

export { lit, q };
