---
name: data-quality-health-score
description: "Mise's Data Health Score (0-100): issue detection, weights, severity, bands and the issue-card format."
when_to_use: "Use when detecting data issues, computing or changing the Health Score, or designing issue cards and Learn mode content."
user-invocable: false
---

# Data quality and the Health Score

`penalty = weight × severity`, `score = clamp(100 − Σ penalty, 0, 100)` in double precision, **rounded once,
half-up to 1 decimal**, for display (D12, ADR 0006, docs/02 "Data Health Score").
**Severity = share of the data affected, 0 to 1** (`min(1, affected / denominator)`, 0 when the denominator is 0).
**Every column is equally important** (importance = 1); per-column importance needs a new owner decision.

| Issue (`id`) | Weight | Severity = affected ÷ denominator |
|---|---|---|
| `missing_values` (NULL or `mise_trim` value in the token list `'' NA N/A null - #N/A`, exact case) | 30 | missing cells ÷ (rows × scored columns) |
| `duplicate_rows` | 20 | (rows − distinct rows) ÷ rows |
| `wrong_or_mixed_types` | 25 | columns with > 5 % of non-missing values not parsing in their dominant type ÷ scored columns |
| `outliers` (IQR, k = 1.5, fences from `quantile_cont(c::DOUBLE, …)`) | 10 | cells outside the fences ÷ non-missing cells, numeric non-ID-like columns only |
| `inconsistent_categories` (case or whitespace variants) | 10 | affected text columns ÷ text columns |
| `structure` (all-missing column, blank, duplicate or generated header) | 5 | **affected columns ÷ scored columns** (a share, not binary) |

Scored columns are the file's own columns; columns Mise adds (`is_outlier_*`) are never scored.
Bands use the **rounded** score: **≥ 90 "Ready to cook"**, **70 to 89.9 "Needs a little prep"**, **< 70 "Needs prep"** (EN + VI).

## Rules
- The score is **pure code**, no AI. **Every tunable value lives in one file:
  `src/engine/config/health-score.json`** (`"version": 1`), validated by `healthScoreConfigSchema` in
  `src/contracts/health-config.ts` (weights sum to exactly 100, bands descending ending at 0, unique tokens).
  It holds the weights, band cut-offs, missing tokens and thresholds; **not** the trim set (that is recipe
  format, ADR 0007). No other file may hold a scoring constant. A change bumps `version` and updates the goldens
  in the same commit.
- Every `Profile` returns the breakdown: `config_version`, and per issue `affected`, `denominator`, `severity`,
  `weight`, `penalty`. Learn mode explains from it and never recomputes.
- **Goldens:** `tests/golden/sales_messy/score.json` and `score.after.json` (interview 02's 16-row CSV):
  86.1 before (penalties 0.80, 2.50, 3.57, 0.33, 6.67; total 13.875) and 98.3 after (0.92 missing, 0.77 outliers).
  Property tests: score in 0-100, never rises when an affected count rises.
- A numeric or date column whose separator or day/month order is not yet confirmed counts as typed for
  "wrong types" and is left out of outliers until confirmed; the score is shown as provisional (D13, D14).
- Every issue card: `{id, title_en, title_vi, why_it_matters_en, why_it_matters_vi,
  affected_count, example_values, sql, fix_step}`. `sql` powers "Show your work";
  `fix_step` is the recipe step Auto-Clean would add.
- `example_values` are shown **locally only** and never sent to any AI.
- ID-like columns: the name, split on non-letters and camelCase, contains a token `id`, `ids`, `code`, `sku`,
  `key` or `mã` (so `Paid` and `Valid` are not ID-like). Used for key duplicates and to skip outliers.
- Wrong types: on the varchar copy; numbers parse with the strict grammar of the detected number format
  (docs/02 "Numbers"; never a bare `TRY_CAST`), dates parse in either day/month order; flag "numbers stored as
  text", "decimal comma", "mixed date formats" and ambiguous day/month columns (D13).
- Auto-Clean defaults are conservative: trim, nullify tokens, cast, parse dates, exact dedupe,
  standardize case; **fill and cap are opt-in**, outliers are flagged by default.
