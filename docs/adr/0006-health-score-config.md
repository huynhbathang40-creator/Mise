# 0006: Health Score: severity, one weights config, golden tests

Status: accepted
Date: 2026-12-11

## Context
The Health Score is the first number a user sees, and Learn mode explains it, so it must be
reproducible and explainable line by line. Interview 02 computed it as
`penalty = weight × severity × importance` and `score = 100 − Σ penalties`, but the skill did not
define severity, so Linh assumed severity is the share of data affected and every column is equally
important. D12 confirms both, and requires all weights, band cut-offs and token lists to live in one
config file covered by golden tests, with interview 02's 16-row sales CSV as the first fixture (86.1
before cleaning, 98.3 after). Rule 4 of the team ("numbers come from code") applies: the score is
computed by the engine, never by a model.

Re-running interview 02's numbers shows two rules it used without stating them. After cleaning, the
file has an extra `is_outlier_Amount` column, yet the missing-value penalty (0.92 = 30 × 3/98) counts
only the 7 original columns. And the outlier share counts non-missing values in numeric columns that
are not identifiers (2 of 26 after cleaning; 1 of 30 before). The ADR has to state both, or the
goldens cannot be reproduced.

## Decision
We will compute each issue's severity as a share from 0 to 1, with every column weighted equally:
missing values are missing cells over rows times scored columns; duplicate rows are the row count minus
the distinct row count, over rows; wrong or mixed types are affected columns over scored columns;
outliers are flagged values over non-missing values in numeric, non-identifier columns; inconsistent
categories are affected text columns over text columns; structure problems are affected columns over
scored columns (blank, duplicate or generated headers and all-missing columns, per docs/02). A share with an empty
denominator is 0. Scored columns are the file's own columns; columns that Mise adds (such as
`is_outlier_*`) are never scored. There is no per-column importance in v1; adding one needs a new owner
decision and a new ADR.

We will compute `penalty = weight × severity` and `score = 100 − Σ penalty` in double precision, clamp
it to 0 to 100, and round it once, half-up to one decimal, for display. The band is chosen from the rounded
value, so the label always matches the number on screen.

We will keep every tunable value in one file, `src/engine/config/health-score.json` (the path and shape
data-profiling-engineer proposed in docs/02), tagged `"version": 1` and validated at load and in tests
by `healthScoreConfigSchema` in `src/contracts/health-config.ts`. It holds the six weights (today 30,
20, 25, 10, 10 and 5 for missing values, duplicate rows, wrong or mixed types, outliers, inconsistent
categories and structure), the band cut-offs (90 and 70), the missing-value token list that profiling
and the default `nullify_tokens` step share, and the thresholds (unparseable share for "wrong type",
dominant-type share, outlier IQR `k` = 1.5, identifier name tokens). The schema requires the weights to
sum to exactly 100, so a file with every severity at 1 scores exactly 0; bands sorted descending and
ending at 0; and unique tokens. No other file may hold a scoring constant. The trim character set is
not in this file, because it changes what a recipe does; it belongs to the recipe format (ADR 0007).

We will return the full breakdown in every `Profile` (ADR 0002): the config version, and per issue the
affected count, the denominator, the severity, the weight and the penalty. Learn mode explains the
score from this breakdown and never recomputes it.

We will pin the behaviour with golden tests in `tests/golden/sales_messy/` (`score.json`, `score.after.json`, per docs/02): the interview 02 CSV must give
86.1 with its five penalties (0.80, 2.50, 3.57, 0.33, 6.67, total 13.875) and, after the interview 02
recipe, 98.3 (0.92 missing, 0.77 outliers). The displayed score and band are compared exactly and
each penalty at the 4 decimals that `score.json` stores. Property tests check that the score stays in
0 to 100 and never rises when an affected count rises. Any change to the config must update the goldens in the same
commit.

## Consequences
The score is reproducible, explainable from one breakdown, and cheap to tune: one file and its
goldens. Because severities are shares, a 16-row file and a 1-million-row file with the same
proportion of problems score the same, which is the intent. The flip side is that one column with a
problem in a narrow file weighs more than in a wide one (1 of 7 columns versus 1 of 70), and a single
inconsistent text column out of two costs half the category weight; both are visible in the breakdown
and accepted for v1. Outlier severity is sensitive on small files, as interview 02 showed when
deduplication tightened the range. The `config_version` in each `Profile` lets saved results be
compared only with results from the same config.

Follow-ups: data-profiling-engineer keeps the six checks, the identifier rule and the band
cut-offs in docs/02 in step with this ADR (DP1) and implements the config and goldens (Phase B); meta-agent
changes the `data-quality-health-score` skill's "structure is binary per issue" wording to a share of
columns (MA2); qa-engineer adds the goldens
to the test plan (QA1); insight-writer writes the band labels and Learn text in EN and VI.

## Alternatives considered
Per-column importance (key columns count more) was rejected by D12 for v1. Severity as a raw count was
rejected because the score would then depend on file size. Spreading weights across the engine code was
rejected because nobody could see or test the whole scoring rule at once. Letting the Function or a
model compute or explain the score with numbers was rejected by the "numbers come from code" rule.
