---
name: kit-design
description: Starter Kit v1 design choices made in Phase B (table naming, which KPIs get expected values, Tableau target table, M step naming)
metadata:
  type: project
---

Choices made 2026-12-11 when building src/gen/{m,dax,tableau,kit} and src/engine/kit (not owner decisions; revisit if QA's
Power BI/Tableau run disagrees):
- DAX table names are the CSV file stems (`fact_<kit>`, `dim_<slug>`, `dim_date`, `clean_<kit>`), because the kit path
  regex in src/contracts/kit.ts forces lowercase file names and Power BI names a Text/CSV table after its file.
- README expected values only for verified DAX (SUM, COUNTROWS, DIVIDE, SAMEPERIODLASTYEAR, ALL); DISTINCTCOUNT only when the
  column has no blanks (BLANK handling is in m-functions-to-verify.md). TOTALYTD/MoM are emitted but get no number.
- Tableau fields target the flat `clean_<kit>.csv`; % of total = `SUM([M]) / MIN({FIXED : SUM([M])})` (knowledge note), not ATTR.
- M fence/median bindings are named per step (`#"s9 Lo"`), not `AmountLo` as in docs/04 §5.3; helpers are byte-identical to §5.3.

**Why:** keeps copy-paste working without renames and keeps every printed number backed by verified semantics.
**How to apply:** when QA reports a mismatch, check these assumptions first; see [[tooling-gotchas]].
