---
name: data-quality-health-score
description: "Mise's Data Health Score (0-100): issue detection, weights, severity, bands and the issue-card format."
when_to_use: "Use when detecting data issues, computing or changing the Health Score, or designing issue cards and Learn mode content."
user-invocable: false
---

# Data quality and the Health Score

`score = 100 − Σ weight(type) × severity(affected share) × importance(column)`, clamped to 0-100.

| Issue | Max points | Severity |
|---|---|---|
| Missing values (incl. pseudo-nulls `'' NA N/A null - #N/A`) | 30 | share of missing cells (column-weighted) |
| Duplicate rows | 20 | share of duplicate rows |
| Wrong / mixed types | 25 | share of columns with > 5 % unparseable in their dominant type |
| Outliers (IQR 1.5 fences) | 10 | share of numeric cells outside fences (capped) |
| Inconsistent categories / whitespace | 10 | share of categorical columns affected |
| Structural (empty column, bad header) | 5 | binary per issue |

Bands: **≥ 90 "Ready to cook"**, **70-89 "Needs a little prep"**, **< 70 "Needs prep"** (EN + VI).

## Rules
- The score is **pure code**, no AI. Weights live in one config file with golden tests, so the
  score is stable across releases. Changing weights = owner-visible change, note it in docs.
- Every issue card: `{id, title_en, title_vi, why_it_matters_en, why_it_matters_vi,
  affected_count, example_values, sql, fix_step}`. `sql` powers "Show your work";
  `fix_step` is the recipe step Auto-Clean would add.
- `example_values` are shown **locally only** and never sent to any AI.
- Key duplicates: ID-like columns (`id|code|mã|sku`, approx_unique ≈ count).
- Wrong types: on the varchar copy, `TRY_CAST(c AS DOUBLE)` / `try_strptime(c, [...formats])`;
  flag "numbers stored as text", "decimal comma", "mixed date formats".
- Auto-Clean defaults are conservative: trim, nullify tokens, cast, parse dates, exact dedupe,
  standardize case; **fill and cap are opt-in**, outliers are flagged by default.
