---
name: cross-tool-verification
description: "Verify Mise's Starter Kit in the real tools: open in Power BI Desktop and Tableau Public and compare numbers with DuckDB."
when_to_use: "Use before a release or after changing DAX, M, Tableau or star-schema generators."
user-invocable: false
---

# Cross-tool verification

For 3 fixtures (simple sales, messy VI export, World Bank sample):
1. Generate the Starter Kit in Mise; note the **expected KPI values** from its README (DuckDB).
2. **Power BI Desktop:** load the CSVs, paste `recipe.pq` into Advanced Editor (set `FilePath`),
   create relationships per `star_schema.md`, mark Dim_Date, paste each DAX measure.
   Check: no errors; totals, YoY, % of total match the README to the displayed precision.
3. **Tableau Public:** connect to the CSVs, create each calculated field from `calculated_fields.md`
   (with compute-using settings); compare totals and ratios.
4. Compare M-cleaned row counts and IQR caps with DuckDB's (percentile semantics!).
5. Record results in `docs/verification/<date>.md` (pass/fail per item, screenshots optional).
Any mismatch → bug for the BI Expert with the fixture and both numbers.
This is a manual check (Windows for Power BI Desktop); automate later if a runner is available.
