// One SQL text per fact kind. Each query returns ONE row whose columns are the fact's placeholder keys (plus `effect`, the
// ranking score, and `top_rows`, the size of the named group). The same text is stored in `InsightFact.sql` and shown by
// "Show your work", so a user who runs it gets the numbers on screen. Rounding happens here (DuckDB `round` rounds half
// away from zero, like Intl `halfExpand`), so the shown SQL reproduces the shown number.
import type { Grain } from '../../contracts/dashboard.ts';
import { MIN_GROUP_ROWS } from '../../contracts/insight.ts';
import { bucketEnd, periodLabel } from './expr.ts';

export interface SeriesInput {
  table: string;
  /** DATE expression and the measure aggregate expression (see expr.ts). */
  date: string;
  measure: string;
  grain: Grain;
}

/** Buckets of the measure by period; only complete periods (the last one may be month to date) with a value. */
function series(i: SeriesInput): string {
  return (
    `WITH b AS (SELECT date_trunc('${i.grain}', ${i.date})::DATE AS p, ${i.measure} AS v FROM ${i.table} WHERE ${i.date} IS NOT NULL GROUP BY 1),\n` +
    `md AS (SELECT max(${i.date}) AS d FROM ${i.table}),\n` +
    `c AS (SELECT p, v FROM b, md WHERE ${bucketEnd('p', i.grain)} <= md.d AND v IS NOT NULL)`
  );
}

/** Last complete period against the one before it. Skipped when there are fewer than two or the earlier one is not above 0. */
export function periodChangeSql(i: SeriesInput): string {
  const chg = 'abs(cur.v / prev.v - 1)';
  return (
    `${series(i)},\n` +
    `r AS (SELECT p, v, row_number() OVER (ORDER BY p DESC) AS rn FROM c)\n` +
    `SELECT round(cur.v, 2) AS value, round(prev.v, 2) AS prev_value, round(${chg}, 4) AS change,\n` +
    `  ${periodLabel('cur.p', i.grain)} AS period, ${periodLabel('prev.p', i.grain)} AS prev_period,\n` +
    `  CASE WHEN ${chg} < 0.005 THEN 'flat' WHEN cur.v > prev.v THEN 'up' ELSE 'down' END AS direction,\n` +
    `  least(1, ${chg})::DOUBLE AS effect\n` +
    `FROM r cur JOIN r prev ON cur.rn = 1 AND prev.rn = 2 WHERE prev.v > 0`
  );
}

/** Best or worst complete period; needs 3 periods and some spread. `effect` is the gap to the average. */
export function extremePeriodSql(i: SeriesInput, which: 'best' | 'worst'): string {
  return (
    `${series(i)},\n` +
    `s AS (SELECT p, v, avg(v) OVER () AS m, count(*) OVER () AS n, min(v) OVER () AS lo, max(v) OVER () AS hi FROM c)\n` +
    `SELECT ${periodLabel('p', i.grain)} AS period, round(v, 2) AS value,\n` +
    `  least(1, abs(v - m) / NULLIF(abs(m), 0))::DOUBLE AS effect\n` +
    `FROM s WHERE n >= 3 AND hi > lo AND m <> 0\n` +
    `ORDER BY v ${which === 'best' ? 'DESC' : 'ASC'}, p DESC LIMIT 1`
  );
}

/** Direction of the least-squares slope over the last 60 complete periods (at least 4). Flat when the drift is under 2 %. */
export function trendSql(i: SeriesInput): string {
  return (
    `${series(i)},\n` +
    `w AS (SELECT p, v, row_number() OVER (ORDER BY p) AS x FROM (SELECT p, v FROM c ORDER BY p DESC LIMIT 60)),\n` +
    `t AS (SELECT regr_slope(v, x) AS slope, regr_slope(v, x) * (count(*) - 1) / NULLIF(abs(avg(v)), 0) AS drift,\n` +
    `  min(p) AS first_p, max(p) AS last_p, count(*) AS n FROM w)\n` +
    `SELECT CASE WHEN abs(drift) < 0.02 THEN 'flat' WHEN slope > 0 THEN 'up' ELSE 'down' END AS direction,\n` +
    `  ${periodLabel('first_p', i.grain)} AS from_period, ${periodLabel('last_p', i.grain)} AS to_period,\n` +
    `  n::DOUBLE AS periods, least(1, abs(drift))::DOUBLE AS effect\n` +
    `FROM t WHERE n >= 4 AND drift IS NOT NULL`
  );
}

export interface CategoryInput {
  table: string;
  /** The category as VARCHAR (NULL and empty groups are left out). */
  category: string;
  measure: string;
}

const groups = (i: CategoryInput) =>
  `WITH g AS (SELECT ${i.category} AS c, ${i.measure} AS v, count(*) AS n FROM ${i.table}\n` +
  `  WHERE ${i.category} IS NOT NULL AND length(${i.category}) > 0 GROUP BY 1)`;

/** The biggest group and its share of the total (a sum or a count). Needs 2 groups and no negative group totals. */
export function topShareSql(i: CategoryInput): string {
  return (
    `${groups(i)}\n` +
    `SELECT c AS top, n::DOUBLE AS top_rows, round(v / t.total, 4) AS share, least(1, v / t.total)::DOUBLE AS effect\n` +
    `FROM g, (SELECT sum(v) AS total, min(v) AS lo, count(*) AS k FROM g) t\n` +
    `WHERE t.k >= 2 AND t.lo >= 0 AND t.total > 0 ORDER BY v DESC, c LIMIT 1`
  );
}

/** The three biggest groups together. Needs 4 groups, no negative group totals and 5 rows or more in each of the three (small cells). */
export function top3Sql(i: CategoryInput): string {
  return (
    `${groups(i)},\n` +
    `r AS (SELECT v, n, row_number() OVER (ORDER BY v DESC, c) AS rn FROM g)\n` +
    `SELECT round(sum(v) FILTER (WHERE rn <= 3) / sum(v), 4) AS share, count(*)::DOUBLE AS n_groups, 3::DOUBLE AS top_n,\n` +
    `  least(1, sum(v) FILTER (WHERE rn <= 3) / sum(v))::DOUBLE AS effect\n` +
    `FROM r HAVING count(*) >= 4 AND min(v) >= 0 AND sum(v) > 0 AND min(n) FILTER (WHERE rn <= 3) >= ${MIN_GROUP_ROWS}`
  );
}

/** Values outside the IQR fences (k = 1.5, quantile_cont on DOUBLE, same as the Health Score). Needs 8 values and spread. */
export function outlierSql(table: string, num: string): string {
  return (
    `WITH s AS (SELECT ${num} AS v FROM ${table} WHERE ${num} IS NOT NULL),\n` +
    `f AS (SELECT quantile_cont(v, 0.25) AS q1, quantile_cont(v, 0.75) AS q3, count(*) AS n FROM s),\n` +
    `o AS (SELECT count(*) FILTER (WHERE v < f.q1 - 1.5 * (f.q3 - f.q1) OR v > f.q3 + 1.5 * (f.q3 - f.q1)) AS k FROM s, f)\n` +
    `SELECT o.k::DOUBLE AS outliers, round(o.k::DOUBLE / f.n, 4) AS share, least(1, 5 * o.k::DOUBLE / f.n)::DOUBLE AS effect\n` +
    `FROM f, o WHERE f.n >= 8 AND f.q3 > f.q1 AND o.k > 0`
  );
}
