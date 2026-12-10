---
name: dax-measures
description: "Generate correct DAX measures from a Mise schema with templates, escaping, DIVIDE, time intelligence and validation."
when_to_use: "Use when emitting or reviewing DAX (measures.dax) for the Starter Kit."
user-invocable: false
---

# DAX measures

Reference: https://learn.microsoft.com/en-us/dax/ · templates in `docs/04` section 2.

Templates (chosen by semantic type): Total `SUM`, Avg `AVERAGE`, Row count `COUNTROWS`,
Distinct `DISTINCTCOUNT` (id columns), % of total `DIVIDE([M], CALCULATE([M], ALL('Dim X')))`,
PY `CALCULATE([M], SAMEPERIODLASTYEAR('Dim Date'[Date]))`, YoY %, YTD `TOTALYTD`,
MoM % with `VAR prev = CALCULATE([M], DATEADD('Dim Date'[Date], -1, MONTH))`.

## Correctness rules (enforced by the generator)
- Tables in single quotes `'Fact Sales'` (escape `'` → `''`); columns in brackets `[Amount]`
  (escape `]` → `]]`). Measures referenced as `[Measure]` without table prefix; unique names,
  never equal to a column name. Vietnamese diacritics are fine inside quotes/brackets.
- Always `DIVIDE(a, b)`, never `/`.
- Time intelligence only when Dim_Date exists, is contiguous, marked as date table, and related.
- Format hints per measure (`#,0`, `0.0%`) noted in comments in v1 (TMDL `formatString` is roadmap, D6).

## v1 delivery (D6)
`powerbi/measures.dax`: one measure per block with a comment line, for Modeling → New measure.
PBIP/TMDL is roadmap.

## Validation
Golden snapshots per fixture; a static lint (balanced parens/quotes, every `[x]` resolves, every
`'T'` is generated, function allow-list); README lists **expected KPI values computed in DuckDB**
so the user can check. Manual open in Power BI Desktop before each release (QA).
