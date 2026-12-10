---
name: tableau-calculated-fields
description: "Generate Tableau calculated fields (aggregates, safe ratios, LOD, table calcs) with correct bracket escaping and compute-using notes."
when_to_use: "Use when emitting or reviewing tableau/calculated_fields.md for the Starter Kit."
user-invocable: false
---

# Tableau calculated fields

Reference: https://help.tableau.com/current/pro/desktop/en-us/calculations_calculatedfields_create.htm ·
templates in `docs/04` section 3.

- Totals `SUM([Amount])`; distinct `COUNTD([Customer ID])`.
- Safe ratio `IIF(SUM([Amount]) = 0, NULL, SUM([Profit]) / SUM([Amount]))`.
- % of total: LOD `SUM([Amount]) / ATTR({FIXED : SUM([Amount])})` or table calc
  `SUM([Amount]) / TOTAL(SUM([Amount]))`.
- Per-dimension LOD `{FIXED [Region] : SUM([Amount])}`.
- YoY % table calc with `LOOKUP(ZN(SUM([Amount])), -1)` — **write "Compute using: YEAR([Order Date])"**
  next to every table calc.
- Outlier flag using `{FIXED : PERCENTILE([Amount], 0.75)}` fences.

Rules: field names in `[...]`, escape `]` as `]]`; use `ZN()`/`IIF()` for nulls and zero; one
field per block with name, formula, description (EN + VI) and compute-using notes.

v1 delivery (D6): `tableau/calculated_fields.md` for Analysis → Create Calculated Field.
`.tds` is roadmap. Validate with golden files + lint (brackets balanced, known functions, fields
exist) and a manual open in Tableau Public before each release.
