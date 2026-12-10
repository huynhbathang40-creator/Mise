# 04: DAX measures, star schema and Tableau calculated fields

**Principle: generate from templates in code, never free-form from an LLM.** The schema
(semantic types from 03) selects templates, and code fills in names with correct quoting.
Claude may *explain* a measure in the Learn view, but it never writes the formula.

## 1. Suggested star schema

Heuristics over the cleaned table `clean`:

| Role | Rule |
|---|---|
| **Fact table** `Fact_<name>` | All measures + foreign keys + the date key |
| **Dimension** `Dim_<Column>` | Each `category` column (≤ about 1,000 distinct values) or a group of columns that are functionally dependent on it (for example `Region` → `Country`). Detect dependency with `COUNT(DISTINCT b)` per `a` = 1. |
| **Date dimension** `Dim_Date` | Generated from `MIN(date)`..`MAX(date)`, contiguous, with Year, Quarter, Month, MonthName (EN + VI), Week, Day, IsWeekend |
| Keys | Integer surrogate keys (`DENSE_RANK() OVER (ORDER BY value)`), plus the natural value kept in the dim |

DuckDB builds the tables in the browser:
```sql
CREATE TABLE dim_region AS SELECT DENSE_RANK() OVER (ORDER BY region) AS region_key, region FROM (SELECT DISTINCT region FROM clean);
CREATE TABLE dim_date AS SELECT d::DATE AS date, year(d) AS year, quarter(d) AS quarter, month(d) AS month, ... FROM range((SELECT min(order_date) FROM clean), (SELECT max(order_date) FROM clean) + INTERVAL 1 DAY, INTERVAL 1 DAY) t(d);
CREATE TABLE fact_sales AS SELECT c.*, r.region_key FROM clean c JOIN dim_region r USING (region);
```
Export each table with `COPY ... TO 'x.csv' (HEADER)` into the DuckDB virtual filesystem, read
the bytes back, then zip them.

If no dimension qualifies, ship a **single flat table + Dim_Date** (still valid for Power BI).

## 2. DAX measures (Power BI)

Template set, chosen per semantic type:

| Measure | Template | When |
|---|---|---|
| Total | `Total Amount = SUM ( 'Fact Sales'[Amount] )` | each measure |
| Average | `Avg Amount = AVERAGE ( 'Fact Sales'[Amount] )` | each measure |
| Row count | `Orders = COUNTROWS ( 'Fact Sales' )` | always |
| Distinct | `Customers = DISTINCTCOUNT ( 'Fact Sales'[Customer ID] )` | each id column |
| % of total | `Amount % of Total = DIVIDE ( [Total Amount], CALCULATE ( [Total Amount], ALL ( 'Dim Region' ) ) )` | measure × key dim |
| Prior year | `Total Amount PY = CALCULATE ( [Total Amount], SAMEPERIODLASTYEAR ( 'Dim Date'[Date] ) )` | date present |
| YoY % | `Total Amount YoY % = DIVIDE ( [Total Amount] - [Total Amount PY], [Total Amount PY] )` | date present |
| YTD | `Total Amount YTD = TOTALYTD ( [Total Amount], 'Dim Date'[Date] )` | date present |
| MoM % | `... = VAR prev = CALCULATE ( [Total Amount], DATEADD ( 'Dim Date'[Date], -1, MONTH ) ) RETURN DIVIDE ( [Total Amount] - prev, prev )` | date present |

Correctness rules the generator enforces:
- **Quoting**: table names always in single quotes `'Fact Sales'` (escape `'` as `''`), columns in
  brackets `[Amount]` (escape `]` as `]]`). Measure names are unique, are not also column names,
  and are referenced as `[Measure]` without a table prefix (DAX convention).
- **Use `DIVIDE`** instead of `/`, so division by zero returns BLANK.
- **Time intelligence needs a proper date table**: contiguous dates covering full years,
  marked as a date table, with a relationship from the fact table. We generate Dim_Date
  (contiguous) and say "Mark as date table" in the instructions, or set it in TMDL (below).
- Keep formatting consistent: `FORMAT_STRING` per measure (`#,0`, `0.0%`) in TMDL.

### Delivery format for Power BI

1. `measures.dax`: plain text with one measure per block, for copy-paste into Power BI Desktop
   (Modeling → New measure). This always works.
2. **Roadmap (not v1, decision D6): a Power BI Project (PBIP) with a TMDL semantic model.** These are
   text files (`definition/tables/*.tmdl`, `relationships.tmdl`) that define tables, columns,
   relationships, measures, format strings and the date-table marking, with a Power Query M
   partition pointing at the CSV path parameter. Users open the `.pbip` in Power BI Desktop and get the
   whole star schema, the measures and the recipe's M steps in one click. *(verify: generate one
   sample by hand in Power BI Desktop, save as PBIP, and use it as the golden template. TMDL syntax
   must match the Desktop version.)*

### Validating DAX

| Layer | How |
|---|---|
| Construction | Template + identifier escaping. Unit tests for names with spaces, quotes, `]`, Vietnamese diacritics. |
| Golden files | Fixture schemas → expected `measures.dax` / TMDL snapshot (Vitest) |
| Static lint | A small checker: balanced parentheses and quotes, every `[x]` resolves to a column or measure, every `'T'` is a generated table, no unknown functions (allow-list of the functions our templates use) |
| Real engine (CI, optional) | Open the generated PBIP in Power BI Desktop on a Windows runner, or validate with Tabular Editor 2 CLI scripting against the TMDL folder *(verify licensing and CLI flags)*. Manual check before each release at minimum. |
| Numeric check | For each measure, compute the same number in DuckDB (for example `SUM(amount)` and YoY) and include it in `README.txt` of the kit ("Total Amount should show 1,234,567"), so users can confirm. |

## 3. Tableau calculated fields

| Field | Formula | When |
|---|---|---|
| Total | `SUM([Amount])` | each measure (also implicit in Tableau) |
| Ratio | `SUM([Profit]) / SUM([Amount])` | 2 related measures |
| Safe ratio | `IIF(SUM([Amount]) = 0, NULL, SUM([Profit]) / SUM([Amount]))` | ratios |
| % of total (LOD) | `SUM([Amount]) / ATTR({FIXED : SUM([Amount])})`, or `SUM([Amount]) / TOTAL(SUM([Amount]))` as a table calc | measure × dim |
| Region total (LOD) | `{FIXED [Region] : SUM([Amount])}` | key dim |
| YoY % | `(ZN(SUM([Amount])) - LOOKUP(ZN(SUM([Amount])), -1)) / ABS(LOOKUP(ZN(SUM([Amount])), -1))` (table calc, compute using YEAR(date)) | date |
| YoY (non-table-calc) | `SUM(IIF(YEAR([Order Date]) = {MAX(YEAR([Order Date]))}, [Amount], 0))` vs the previous year | date |
| Customers | `COUNTD([Customer ID])` | id |
| Is outlier | `[Amount] > {FIXED : PERCENTILE([Amount], 0.75)} + 1.5 * ({FIXED : PERCENTILE([Amount], 0.75)} - {FIXED : PERCENTILE([Amount], 0.25)})` | flagged measures |

Rules: field names in brackets `[Order Date]`, with `]` escaped as `]]`. Use `ZN()` and `IIF()` to
avoid null and zero issues. Write the compute-using instructions next to each table calc.

### Delivery format for Tableau

1. `tableau_calculated_fields.md`: name, formula, description and "compute using" notes for
   copy-paste (Analysis → Create Calculated Field). This always works.
2. **Roadmap (not v1, decision D6): `.tds` data source**: Tableau's XML data-source file can hold a text connection to
   the CSV and `<column caption="Profit Ratio" role="measure" ...><calculation class="tableau" formula="SUM([Profit])/SUM([Amount])"/></column>`
   entries, so the fields appear automatically. *(verify: the .tds schema is not formally documented.
   Build the template by saving a data source from Tableau Desktop or Public and test-open every
   generated file.)*

Validate with the same golden-file and lint approach (bracket balance, known functions, referenced
fields exist), plus a manual open in Tableau Public before each release.

## 4. Starter Kit zip layout

```
mise-starter-kit-<name>-<date>.zip
├── README.txt                  # EN + VI: how to open in Power BI / Tableau, expected KPI values
├── data/
│   ├── clean_<name>.csv        # flat cleaned table (UTF-8 with BOM for Excel compatibility)
│   ├── fact_<name>.csv
│   ├── dim_<x>.csv ...
│   └── dim_date.csv
├── powerbi/
│   ├── recipe.pq               # Power Query M (from 02)
│   ├── measures.dax
│   └── <name>.pbip + <name>.SemanticModel/definition/*.tmdl   (roadmap, not in v1)
├── tableau/
│   ├── calculated_fields.md
│   └── <name>.tds              (roadmap, not in v1)
├── schema/
│   ├── star_schema.md          # diagram (Mermaid) + table/column descriptions
│   └── data_dictionary.csv     # column, type, semantic type, description, null %, example
└── mise.recipe.json            # re-import into Mise next month
```

Zip in the browser with **fflate** (small, fast, streaming) or JSZip. Never upload.

## Decisions

- Template-based generators for star schema, DAX and Tableau, with escaping and golden tests.
- **v1 ships the copy-paste text files only (D6):** cleaned CSV, star schema notes, DAX, Power Query M, Tableau calculated fields, README with expected KPI values. Add PBIP/TMDL and `.tds` later (roadmap) once hand-built golden
  templates are verified in the real tools.
- Print the expected KPI values in README so users can confirm the measures.

## Sources

- DAX reference: https://learn.microsoft.com/en-us/dax/
- DIVIDE: https://learn.microsoft.com/en-us/dax/divide-function-dax
- SAMEPERIODLASTYEAR: https://learn.microsoft.com/en-us/dax/sameperiodlastyear-function-dax
- TOTALYTD: https://learn.microsoft.com/en-us/dax/totalytd-function-dax
- Time intelligence and date tables: https://learn.microsoft.com/en-us/power-bi/transform-model/desktop-date-tables
- DAX syntax (naming, quoting): https://learn.microsoft.com/en-us/dax/dax-syntax-reference
- Star schema guidance for Power BI: https://learn.microsoft.com/en-us/power-bi/guidance/star-schema
- Power BI Projects (PBIP): https://learn.microsoft.com/en-us/power-bi/developer/projects/projects-overview
- TMDL overview: https://learn.microsoft.com/en-us/analysis-services/tmdl/tmdl-overview
- Power Query M reference: https://learn.microsoft.com/en-us/powerquery-m/
- Tableau calculated fields: https://help.tableau.com/current/pro/desktop/en-us/calculations_calculatedfields.htm
- Tableau functions reference: https://help.tableau.com/current/pro/desktop/en-us/functions_all_categories.htm
- Tableau LOD expressions: https://help.tableau.com/current/pro/desktop/en-us/calculations_calculatedfields_lod.htm
- Tableau table calculations: https://help.tableau.com/current/pro/desktop/en-us/calculations_tablecalculations.htm
- Tableau data source files (.tds): https://help.tableau.com/current/pro/desktop/en-us/environment_datasource_page.htm
- fflate: https://github.com/101arrowz/fflate
