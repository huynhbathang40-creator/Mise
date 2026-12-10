# Tableau calculated fields reference notes (Tableau Help)

Retrieved: 2026-12-10

## Calculated fields basics
Source: https://help.tableau.com/current/pro/desktop/en-us/calculations_calculatedfields_create.htm
- Create one with **Analysis → Create Calculated Field**: enter a name and a formula, then OK. The field appears in the
  Data pane with "=" next to its type icon. The original data is untouched.
- There are three kinds of calculation:
  - **basic**: row-level, or aggregate at the view level;
  - **LOD expressions**: INCLUDE / EXCLUDE / FIXED;
  - **table calculations**: computed at the view's level of detail only.
- Docs example, a safe ratio: `IIF([Sales] !=0, [Discount]/[Sales],0)`.
- A numeric calculated field is added as a measure and is aggregated as SUM by default.

## Level of Detail (LOD) expressions
Source: https://help.tableau.com/current/pro/desktop/en-us/calculations_calculatedfields_lod.htm
- Syntax: `{[FIXED | INCLUDE | EXCLUDE] <dimension declaration> : <aggregate expression>}`
- **FIXED**: computes with only the listed dimensions, whatever is in the view. It ignores view filters
  except context, data source and extract filters. Example: `{ FIXED [Region] : SUM([Sales]) }`.
- **INCLUDE**: the listed dimensions *plus* the view's dimensions. Example: `{ INCLUDE [Customer Name] : SUM([Sales]) }`.
- **EXCLUDE**: removes dimensions from the view's level of detail, which is useful for percent of total. Example: `{EXCLUDE [Region]: SUM([Sales])}`.
  Cannot be used in row-level expressions.
- **Table-scoped**: `{MIN([Order Date])}` is the same as `{FIXED : MIN([Order Date])}`.
- Separate several dimensions with commas. A dimension can be a date expression: `{FIXED YEAR([Order Date]) : SUM([Sales])}`.
- The aggregate expression **must be aggregated**. `ATTR` is **not supported** inside the LOD, and table
  calculations are not allowed inside it. LODs can be nested.
- Mise consequence: percent of total = `SUM([Amount]) / MIN({FIXED : SUM([Amount])})`.
  The outer MIN is a valid aggregate of a constant. Never put `ATTR` *inside* the braces.

## Table calculations
Source: https://help.tableau.com/current/pro/desktop/en-us/calculations_tablecalculations.htm (linked from the page above)
- Table calculations transform values at the view's level of detail only, so every table calc that Mise ships
  comes with "Compute using" instructions.
