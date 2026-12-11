---
name: descriptive-statistics
description: "Descriptive statistics Mise computes in code: percentiles/IQR, trends, period change, concentration, ranking insight candidates."
when_to_use: "Use when computing KPIs, insight facts, outlier fences, trend direction or deltas."
user-invocable: false
---

# Descriptive statistics (computed in DuckDB, never by an LLM)

- **Percentiles / IQR:** `quantile_cont(c::DOUBLE, [0.25, 0.5, 0.75])` (always cast: on a DECIMAL column DuckDB
  rounds the interpolated quartile to the column's scale; docs/02); fences `q1 − 1.5·IQR`, `q3 + 1.5·IQR`.
  Same semantics in M (`List.Percentile` with ExcelInc) and Tableau (`PERCENTILE`): golden-test it.
- **Period change:** `(cur − prev) / NULLIF(prev, 0)`; report direction (up/down/flat with a ±0.5 %
  dead band) and skip when `prev` is 0 or missing.
- **Trend direction:** sign of the regression slope over ≤ 60 buckets (`regr_slope(y, x)`), only
  with ≥ 4 buckets.
- **Concentration:** top-1 share and top-3 share of a measure by category.
- **Best/worst period**, outlier count, distinct count of IDs, data-quality caveat (from the score).
- **Small-cell rule:** groups with < 5 rows are not reported in AI payloads (privacy).
- **Ranking insight candidates:** score by effect size (|change|, share, slope × level) and keep
  the top 5-8; tie-break by measure priority.
- Each fact keeps the SQL that produced it and its format hint (`currency`, `percent`, `int`,
  `decimal`, `date`). Rounding and formatting happen at render time with `Intl`.
- Watch out: averages of averages, mixing currencies/units, partial last period (flag "month to
  date"), and year columns mistaken for measures.
