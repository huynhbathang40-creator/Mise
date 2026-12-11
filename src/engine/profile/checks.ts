// Named check queries and verdict rules for profiling (docs/02 "Profiling", "Ambiguous dates", "Numbers").
// SQL builders return the exact text that runs, so "Show your work" shows what produced the number.
// Verdict functions are pure and unit-tested without DuckDB.
import type { DateOrderCheck, NumberFormatCheck } from '../../contracts/profile.ts';
import { lit, q, NUMBER_GRAMMAR, numMacro, stripExpr, type NumberLabel } from '../../gen/sql/index.ts';

export const VIEW = 'mise_prof';
const NUMERIC_LABELS = ['en', 'eu', 'space', 'apostrophe'] as const satisfies readonly NumberLabel[];
export { NUMERIC_LABELS };

// ---------------------------------------------------------------------------------------------------------
// Date formats the type check knows. Both day/month orders are listed so the score never depends on a guess.

export interface DatePattern {
  format: string;
  cls: 'ymd' | 'slash' | 'dash' | 'dot' | 'name';
}
export const DATE_PATTERNS: readonly DatePattern[] = [
  { format: '%Y-%m-%d', cls: 'ymd' },
  { format: '%Y/%m/%d', cls: 'ymd' },
  { format: '%Y.%m.%d', cls: 'ymd' },
  { format: '%d/%m/%Y', cls: 'slash' },
  { format: '%m/%d/%Y', cls: 'slash' },
  { format: '%d-%m-%Y', cls: 'dash' },
  { format: '%m-%d-%Y', cls: 'dash' },
  { format: '%d.%m.%Y', cls: 'dot' },
  { format: '%m.%d.%Y', cls: 'dot' },
  { format: '%b %d %Y', cls: 'name' },
  { format: '%B %d %Y', cls: 'name' },
  { format: '%d %b %Y', cls: 'name' },
  { format: '%d %B %Y', cls: 'name' },
];
export const DATE_CLASSES = ['ymd', 'slash', 'dash', 'dot', 'name'] as const;

const dateParses = (s: string, format: string) => `mise_year_ok(try_strptime(${s}, ${lit(format)})) IS NOT NULL`;

// ---------------------------------------------------------------------------------------------------------
// Column query (named check `column_stats`): everything one column needs from one scan.

export interface ColumnQuery {
  sql: string;
}

/** `t` gives raw `r` and the trimmed non-missing value `s` (NULL for NULL and for missing tokens). */
function withT(col: string, tokens: readonly string[]): string {
  return `WITH t AS (\n  SELECT ${q(col)} AS r,\n         CASE WHEN ${q(col)} IS NULL OR mise_trim(${q(col)}) IN (${tokens.map(lit).join(', ')}) THEN NULL ELSE mise_trim(${q(col)}) END AS s\n  FROM ${VIEW}\n)`;
}

export function columnStatsSql(col: string, tokens: readonly string[]): string {
  const num = NUMERIC_LABELS.map(
    (l) => `count(*) FILTER (WHERE regexp_full_match(s, ${lit(NUMBER_GRAMMAR[l])})) AS n_${l}`,
  );
  return `${withT(col, tokens)}
SELECT count(*) AS n,
       count(*) FILTER (WHERE s IS NULL) AS missing,
       count(*) FILTER (WHERE r IS NOT NULL AND s IS NULL) AS pseudo_null,
       count(*) FILTER (WHERE s IS NOT NULL AND r <> s) AS padded,
       count(s) AS nonmissing,
       approx_count_distinct(s) AS distinct_approx,
       count(DISTINCT s) AS d_exact,
       count(DISTINCT lower(s)) AS d_lower,
       ${num.join(',\n       ')},
       count(*) FILTER (WHERE regexp_full_match(s, '[+-]?\\d+')) AS n_plain,
       count(*) FILTER (WHERE regexp_full_match(s, '[+-]?0\\d+')) AS lead0,
       count(*) FILTER (WHERE lower(s) IN ('true', 'false')) AS n_bool,
       count(*) FILTER (WHERE regexp_matches(s, '(^|[^0-9])[0-9]{4}([^0-9]|$)')) AS n_year
FROM t`;
}

/** Date format counts (only run for columns that look like dates). */
export function dateCountsSql(col: string, tokens: readonly string[]): string {
  const per = DATE_PATTERNS.map(
    (p, i) => `count(*) FILTER (WHERE ${dateParses('s', p.format)}) AS p${i}`,
  );
  const cls = DATE_CLASSES.map((c) => {
    const any = DATE_PATTERNS.filter((p) => p.cls === c)
      .map((p) => dateParses('s', p.format))
      .join(' OR ');
    return `count(*) FILTER (WHERE ${any}) AS c_${c}`;
  });
  return `${withT(col, tokens)}\nSELECT ${[...per, ...cls].join(',\n       ')}\nFROM t`;
}

/** Docs/02 `date_order` check, on the varchar view. Counts only. */
export function dateOrderSql(col: string, tokens: readonly string[]): string {
  const re = lit('^(\\d{1,2})[/.-](\\d{1,2})[/.-](\\d{4})$');
  return `${withT(col, tokens)},
p AS (
  SELECT s, regexp_full_match(s, ${re}) AS shaped,
         TRY_CAST(regexp_extract(s, ${re}, 1) AS INT) AS a,
         TRY_CAST(regexp_extract(s, ${re}, 2) AS INT) AS b
  FROM t WHERE s IS NOT NULL
)
SELECT count(DISTINCT s) FILTER (WHERE shaped) AS n_numeric_dates,
       count(DISTINCT s) FILTER (WHERE shaped AND a BETWEEN 13 AND 31 AND b BETWEEN 1 AND 12) AS day_first_proof,
       count(DISTINCT s) FILTER (WHERE shaped AND b BETWEEN 13 AND 31 AND a BETWEEN 1 AND 12) AS month_first_proof,
       count(DISTINCT s) FILTER (WHERE shaped AND a BETWEEN 1 AND 12 AND b BETWEEN 1 AND 12 AND a <> b) AS ambiguous,
       count(DISTINCT s) FILTER (WHERE shaped AND a = b AND a BETWEEN 1 AND 12) AS same_either_way,
       count(DISTINCT s) FILTER (WHERE shaped AND NOT ((a BETWEEN 1 AND 31 AND b BETWEEN 1 AND 12) OR (b BETWEEN 1 AND 31 AND a BETWEEN 1 AND 12))) AS impossible
FROM p`;
}

export function dateOrderVerdict(c: Omit<DateOrderCheck, 'verdict'>): DateOrderCheck['verdict'] {
  if (c.n_numeric_dates === 0) return 'none';
  if (c.day_first_proof > 0 && c.month_first_proof > 0) return 'conflict';
  if (c.day_first_proof > 0) return 'day_first_evidence';
  if (c.month_first_proof > 0) return 'month_first_evidence';
  if (c.ambiguous > 0) return 'ambiguous';
  return c.same_either_way > 0 ? 'indifferent' : 'none';
}

/** The order the file proves or does not matter (no user question), else null. */
export function resolvedOrder(v: DateOrderCheck['verdict']): 'dmy' | 'mdy' | null {
  if (v === 'day_first_evidence' || v === 'indifferent') return 'dmy';
  if (v === 'month_first_evidence') return 'mdy';
  return null;
}

// ---------------------------------------------------------------------------------------------------------
// Number format verdict (docs/02 "Detecting the format")

export interface NumberCounts {
  nonmissing: number;
  n_plain: number;
  n_en: number;
  n_eu: number;
  n_space: number;
  n_apostrophe: number;
}

export function compatibleLabels(c: NumberCounts): NumberFormatCheck['candidates'] {
  return NUMERIC_LABELS.filter((l) => c[`n_${l}`] === c.nonmissing);
}

/** SQL that counts values on which two formats give a different number (run only when several are compatible). */
export function formatDiffSql(col: string, tokens: readonly string[], a: NumberLabel, b: NumberLabel): string {
  const canon = (l: NumberLabel) => `TRY_CAST(${stripExpr(l, 's')} AS DOUBLE)`;
  return `${withT(col, tokens)}\nSELECT count(*) FILTER (WHERE ${canon(a)} IS DISTINCT FROM ${canon(b)}) AS different\nFROM t WHERE s IS NOT NULL`;
}

// ---------------------------------------------------------------------------------------------------------
// Typed values (stats, outliers). `numeric` expressions read the raw text through the format's macro.

export function numericStatsSql(col: string, label: NumberLabel): string {
  return `WITH c AS (SELECT ${numMacro(label)}(${q(col)}) AS canon FROM ${VIEW} WHERE ${q(col)} IS NOT NULL),
v AS (SELECT canon, TRY_CAST(canon AS DOUBLE) AS v FROM c WHERE canon IS NOT NULL)
SELECT arg_min(canon, v) AS mn, arg_max(canon, v) AS mx,
       avg(v) AS mean, stddev_samp(v) AS std,
       quantile_cont(v, 0.25) AS q25, quantile_cont(v, 0.5) AS q50, quantile_cont(v, 0.75) AS q75,
       bool_and(regexp_full_match(canon, '[+-]?\\d+(\\.0+)?')) AS whole,
       max(length(regexp_replace(split_part(canon, '.', 1), '^[+-]', ''))) AS int_digits,
       max(length(split_part(canon, '.', 2))) AS frac_digits
FROM v`;
}

export function outlierSql(col: string, label: NumberLabel, k: number): string {
  return `WITH v AS (SELECT TRY_CAST(${numMacro(label)}(${q(col)}) AS DOUBLE) AS v FROM ${VIEW}),
f AS (SELECT quantile_cont(v, 0.25) AS q1, quantile_cont(v, 0.75) AS q3 FROM v)
SELECT count(v) AS n_numeric,
       count(*) FILTER (WHERE v < f.q1 - ${k}*(f.q3-f.q1) OR v > f.q3 + ${k}*(f.q3-f.q1)) AS n_outliers
FROM v, f`;
}

export function outlierExamplesSql(col: string, label: NumberLabel, k: number): string {
  return `WITH v AS (SELECT ${numMacro(label)}(${q(col)}) AS canon, TRY_CAST(${numMacro(label)}(${q(col)}) AS DOUBLE) AS v FROM ${VIEW}),
f AS (SELECT quantile_cont(v, 0.25) AS q1, quantile_cont(v, 0.75) AS q3 FROM v)
SELECT DISTINCT canon FROM v, f WHERE v < f.q1 - ${k}*(f.q3-f.q1) OR v > f.q3 + ${k}*(f.q3-f.q1) ORDER BY canon LIMIT 3`;
}

export function dateRangeSql(col: string, tokens: readonly string[], formats: readonly string[]): string {
  const parse = formats.map((f) => `mise_year_ok(try_strptime(s, ${lit(f)}))`).join(', ');
  return `${withT(col, tokens)},\nd AS (SELECT COALESCE(${parse})::DATE AS d FROM t WHERE s IS NOT NULL)\nSELECT min(d)::VARCHAR AS mn, max(d)::VARCHAR AS mx FROM d`;
}

export function textRangeSql(col: string, tokens: readonly string[]): string {
  return `${withT(col, tokens)}\nSELECT left(min(s), 256) AS mn, left(max(s), 256) AS mx FROM t`;
}

export function missingExamplesSql(col: string, tokens: readonly string[]): string {
  return `${withT(col, tokens)}\nSELECT DISTINCT left(r, 256) AS v FROM t WHERE r IS NOT NULL AND s IS NULL ORDER BY v LIMIT 3`;
}

export function notParsingExamplesSql(col: string, tokens: readonly string[], parses: string): string {
  return `${withT(col, tokens)}\nSELECT DISTINCT left(s, 256) AS v FROM t WHERE s IS NOT NULL AND NOT (${parses}) ORDER BY v LIMIT 3`;
}

export function variantExamplesSql(col: string, tokens: readonly string[]): string {
  return `${withT(col, tokens)},
x AS (SELECT DISTINCT r, s FROM t WHERE s IS NOT NULL)
SELECT left(r, 256) AS v FROM x
WHERE r <> s OR lower(s) IN (SELECT lower(s) FROM x GROUP BY 1 HAVING count(DISTINCT s) > 1)
ORDER BY v LIMIT 3`;
}

export const DUPLICATES_SQL = `SELECT count(*) AS n, (SELECT count(*) FROM (SELECT DISTINCT * FROM ${VIEW})) AS n_distinct FROM ${VIEW}`;

export function dateClassParses(cls: DatePattern['cls'], s = 's'): string {
  return DATE_PATTERNS.filter((p) => p.cls === cls)
    .map((p) => dateParses(s, p.format))
    .join(' OR ');
}

export function numberParses(label: NumberLabel, s = 's'): string {
  return `regexp_full_match(${s}, ${lit(NUMBER_GRAMMAR[label])})`;
}
