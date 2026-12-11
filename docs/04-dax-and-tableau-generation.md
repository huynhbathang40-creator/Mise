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
| % of total (LOD) | `SUM([Amount]) / MIN({FIXED : SUM([Amount])})` (the outer `MIN` aggregates the constant; `knowledge/bi-expert/docs/tableau-calculations-reference.md`), or `SUM([Amount]) / TOTAL(SUM([Amount]))` as a table calc | measure × dim |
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

Zip in the browser with **fflate** (small, fast, streaming; chosen in docs/07 and [build-contract.md](build-contract.md)), inside the
engine worker's `buildKit` (ADR 0002). The file list is the `KitManifest` in `src/contracts/kit.ts`. Never upload.

## 5. Power Query M: the same results as recipe.sql (D13, D14)

`powerbi/recipe.pq` replays the recipe in Power Query. D14 requires the **same result as `recipe.sql` on the same
file**: every cell, every NULL, the same column types and the same row count. This section is the M side of the recipe
contract in [02](02-browser-data-engine.md) ("Ambiguous dates", "Numbers", "Trim", "Upper case and ß", "Recipe compile
rules (SQL)", "Excel files") and [ADR 0007](adr/0007-recipe-dates-locale-casts-trim.md). It is written so the M emitter
(`src/gen/m/`, Phase B) can be built from it directly: one TypeScript template per helper and per op, no LLM.

**Aligned with docs/02's final SQL (DP2) on 2026-12-11 (task BI2).** docs/02 adopted all seven SQL changes this section
proposed (5.4), so every SQL macro in "Recipe compile rules (SQL)" now has exactly one M helper (5.2). Two changes on the M
side close items docs/02 and ADR 0007 left open: **the integer cast branches per file in M too** (`MiseCast`, 5.2 "cast"),
and **numbers are parsed with no culture argument at all** (`MiseExact` replaces `Number.FromText(..., "en-US")`).

**Which recipe the M is compiled from.** `recipe.sql` is compiled from the *effective* steps for the file at hand (02, replay
rule 7: wholeness, widened `precision`/`scale`, format fit and date order are measured first). `recipe.pq` is compiled from
the *recipe* steps, because Power Query re-runs it on next month's file without Mise: the decisions that depend on the file
(integer or decimal) are made inside the M at refresh, by the same rule. On the kit's own file both give the same cells.
Each step is self-contained (ADR 0007): the emitter reads the step and the `mise_recipe` version's `TRIM_CHARS`, never the
file, the device locale or a global setting. `precision` and `scale` are read only for the warning comment in 5.5 row 1.

### 5.1 What was checked, and how (2026-12-11)

No web page was re-fetched for this revision (BI2); the notes below are from BI1 and from `knowledge/bi-expert/`.

| Source | Status |
|---|---|
| `knowledge/bi-expert/docs/power-query-m-reference.md` (Learn, 2026-12-10) | `List.Percentile` with `PercentileMode.ExcelInc` (the default) = Excel `PERCENTILE.INC` = DuckDB `quantile_cont`; `knowledge/bi-expert/examples/02-iqr-fences-match-power-query.py` passes. `Csv.Document` options. `Table.TransformColumnTypes` culture argument (not used for recipe columns). Marked **[verified]**. |
| `knowledge/bi-expert/docs/m-functions-to-verify.md` | **NOT FETCHED**: `Text.Trim` with a list, `Date.FromText` options, `Int64.From` / `Number.From` rounding and culture, Power BI data types. Still open for BI1. |
| Microsoft Learn through web search result summaries (BI1; the pages were not opened) | `Text.Trim(text, optional trim)`: `trim` is a single character or a **list of single characters** and replaces the default set. `Date.FromText` options `Format` and `Culture`; without `Format` it parses "best effort". Marked **[search]**. |
| Forums and books quoting the Power BI data types page | Fixed decimal = 4 decimals, 19 digits; Decimal number = double, about 15 significant digits. Marked **[secondary]**. |
| docs/02, measured in DuckDB-WASM 1.32.0 (DP2) | Every DuckDB behaviour below. Marked **[measured]**. |
| JavaScript mirror of the BI1 M helpers against DuckDB (BI1) | Numbers 360/360, trim 29/29 (DP2: 28/29, the one difference is a leading U+FEFF dropped by the Arrow decoder, not the trim set), dates 58/58. **The helpers in 5.2 and 5.3 changed since** (`MiseExact`, `MiseCellText`, `MiseCast`), so the mirror must be updated and re-run in Phase B before the parity goldens are frozen. |
| `MiseExact` exactness, Node (BI2) | `Number(I & F) / 10^len(F)` equals `parseFloat("I.F")` on **2,000,000 of 2,000,000** random values with up to 15 digits (IEEE division of two exact doubles is correctly rounded, so this is exact by construction up to 15 digits). |
| From memory, **not verified** | `Character.FromNumber`, `Text.SplitAny`, `Text.Select(t, {"0".."9"})`, `Text.AfterDelimiter`, `List.FirstN` with a condition, `List.Accumulate`, record merge `&`, `#date` raising an error on 31 February, the `#(000B)` escape, `Number.FromText` on digit-only text without a culture, `Text.From` of a whole number below 10^15 (plain digits, no group separator), `Number.Mod`, `DateTime.Time`, a type value held in a variable as the third item of `Table.TransformColumns`, `List.AllTrue({})` = `true`, `Text.Upper(_, "en-US")` and `ß`, `Table.Distinct` keeping the first row with an ordinal (case-sensitive) comparison, `and`/`or` short-circuiting, `Csv.Document` dropping a UTF-8 BOM. Marked **[memory]**. |

### 5.2 Rules: one M helper per SQL macro, then one rule per recipe field

The M helpers are emitted once, at the top of the `let`, and only when a step uses them, the same way `recipe.sql` emits
its macros. Each line is the pair that a parity golden pins.

| `recipe.sql` (docs/02) | `recipe.pq` | Rule both implement |
|---|---|---|
| `mise_trim(x)` | `MiseTrim(v)` = `Text.Trim(v, MiseWhiteSpace)` | Remove the 25 `White_Space` code points (`TRIM_CHARS`) from the start and the end only; inner spaces, U+200B, U+FEFF, U+0008 stay; NULL stays NULL. Never a default trim. |
| `mise_year_ok(t)` | the `%Y` branch of `MiseDateWith` | Year is exactly 4 digits and 1000 to 9999, checked **per format**. |
| `COALESCE(mise_year_ok(try_strptime(mise_trim(c), 'f1')), ...)::DATE` | `MiseDate(v, {f1, f2, ...})` | Formats in the recipe's order; the first that reads the whole trimmed value wins; none → NULL. |
| `mise_num_<label>(x)` (strict grammar, then strip) | `MiseCanon(s, groupChars, decimalChar)` on `MiseTrim(s)` | `[+-]?(\d{1,3}(G\d{3})+\|\d+)(D\d+)?`, ASCII digits only; delete `G`, turn `D` into `.`; anything else NULL, never repaired. |
| `TRY_CAST(... AS DECIMAL(p,s))` | `MiseExact(c)` | Culture-free: the digits are parsed as an integer and divided once by an exact power of ten. |
| `mise_whole(v)` + replay rule 7 (wholeness measured per file) | `MiseWholeText(c)` + `MiseCast(..., toInteger = true)` | Integer type only if **every** non-missing value in this file is whole (`2.0` and `5.00` are whole, `2.5` is not); otherwise the column stays decimal and keeps `2.5`. Nothing is ever rounded. |
| `mise_upper(x)` | `Text.Upper(MiseTrim(t), "en-US")` | Upper case of the trimmed value; `ß` stays `ß` (SQL by construction, M **[memory]**; owner question in 02). |
| typed-cell writer (02 "Excel files") | `MiseCellText(v)` | An Excel cell becomes the text the writer gives it (date → `YYYY-MM-DD`, logical → `true`/`false`, whole number → digits), so the text ops see the same value in both. CSV cells are already text. |
| `quantile_cont(c::DOUBLE, p)` | `List.Percentile(vals, p, [PercentileMode = PercentileMode.ExcelInc])` | Linear interpolation (PERCENTILE.INC) on the non-null values of the previous step. **[verified]** |

#### Rules, one per recipe field

Names and values are escaped with the M rule (identifiers `#"..."`, `"` doubled inside any M string). Numbers in the M
text (`k`, frozen fences) are written culture-free by the emitter (`String(n)` on a finite number, never `toLocaleString`).

**Source.** CSV: `Csv.Document(File.Contents(FilePath), [Delimiter = "<source.delimiter>", Encoding = 65001, QuoteStyle = QuoteStyle.Csv])`
(65001 for `utf-8`; another `source.encoding` maps to its Windows code page from a fixed table in the emitter, which throws on
an unknown one). XLSX: `Excel.Workbook(File.Contents(FilePath), null, true){[Item = "<sheet>", Kind = "Sheet"]}[Data]`.
If `source.header_row` is above 1, `Table.Skip(<source>, header_row - 1)` comes before
`Table.PromoteHeaders(..., [PromoteAllScalars = true])`. Then two fixed steps:
- `Check Columns`: stops with `error Error.Record("Mise", ...)` naming the missing columns, the M version of replay rule 1
  (schema check first). It uses the names from `expected_columns` after any stored rename mapping.
- `Empty To Null`: `""` becomes `null`. DuckDB `read_csv(all_varchar = true)` gives NULL for an empty and a quoted-empty
  field and keeps `" "` **[measured]**; the Excel writer turns `""` into NULL (02). A value of spaces is not touched here.

**trim (D14 c).** `MiseWhiteSpace = List.Transform({9..13, 32, 133, 160, 5760, 8192..8202, 8232, 8233, 8239, 8287, 12288}, Character.FromNumber)`,
the 25 code points of `TRIM_CHARS` in decimal, next to the SQL macro's hex list in the golden. The emitter renders this list
**from `TRIM_CHARS`** (not a second hand-typed copy), and a unit test asserts that both renderings decode to the same 25
code points. The step is `Table.TransformColumns(prev, List.Transform({cols}, (c) => {c, each MiseTrim(MiseCellText(_))}))`.
`Text.Trim` with a list is **[search]**. Fallbacks if QA finds a Power BI Desktop version that rejects the list:
`Text.TrimStart` / `Text.TrimEnd` with the same list **[memory]**, then a `List.Accumulate` loop that drops end characters
while `List.Contains(MiseWhiteSpace, ...)`. All 25 are in the BMP. `nullify_tokens`, `standardize_case`, `parse_date` and
`cast` call `MiseTrim` themselves, as the SQL calls `mise_trim`, whether or not the recipe has a `trim` step.

**nullify_tokens.** SQL: `CASE WHEN mise_trim(c) IN (<tokens>) THEN NULL ELSE c END` (the untrimmed value is kept).
M: `each let t = MiseCellText(_) in if t is text and List.Contains({<tokens>}, MiseTrim(t)) then null else _`. Exact case on
both sides (`IN` and `List.Contains`). `columns: ["*"]` becomes `Table.ColumnNames(prev)` at refresh, which is the column list
SQL sees. Not `Table.ReplaceValue`: that compares the untrimmed value, so `" N/A "` would stay.

**standardize_case (upper).** `each let t = MiseCellText(_) in if t is text then Text.Upper(MiseTrim(t), "en-US") else _`
against `mise_upper(c)`. The fixed culture avoids the Turkish `i`. Vietnamese is the same on both sides
(`đường Hà Nội` → `ĐƯỜNG HÀ NỘI` **[measured]** in DuckDB). Until the owner answers the `ß` question and QA runs the 24-character
vector list from 02 in Power Query, the emitter adds a warning comment to any `standardize_case` step whose column held `ß`
or `ẞ` in the profiled file. A case-mapping table (`standardize_case` with a mapping) has no SQL compile rule in 02 yet, so
the M emitter throws on it (5.5 row 10).

**parse_date (D13).** The order comes **only** from `formats`, which already encode the confirmed `day_month_order`. M never
uses a culture and **does not use `Date.FromText`**: without `Format` it parses "best effort" **[search]**, and an ignored
`Format` would be the silent guess D13 forbids. The emitter turns each `strptime` format into a token list for
`MiseDateWith`, which mirrors DuckDB's `strptime` for exactly the subset zod allows (02: `%d %m %Y %b %B`, literals and the
space, and `%Y` required):

| `strptime` token | DuckDB behaviour **[measured]** | `MiseDateWith` |
|---|---|---|
| `%d`, `%m` | 1-2 digits (`5/1/2026` = 5 January); `005` and `0` fail | 1-2 ASCII digits; `#date` rejects 0 and 31 February → `null` |
| `%Y` | 1-4 digits, so `mise_year_ok` keeps only 1000-9999 | exactly 4 digits and ≥ 1000 |
| `%b` / `%B` | English abbreviations / full names, any case (`nov`, `NOV`); `Sept` fails | `Text.Lower`, then `List.PositionOf` in the English list; no culture |
| space | one or more of space, tab, LF, VT, FF, CR; NBSP and U+2003 fail; `Nov4` fails | a run of ≥ 1 of those 6 characters |
| `/` `-` `.` `,` and other literals | exact | exact (`Text.Middle` compare) |
| anything else | zod rejects it | **the emitter throws** |

Each step gets a comment from the recipe record, wording from `docs/ux/01-date-order-confirmation.md`:
`// Dates in Order Date are read day first. You chose this in Mise (day_month_order: dmy, source: user).`
(`source: evidence`, proposed here for insight-writer to confirm: "Mise found dates in this column that only work day
first." It never quotes a value, because the step holds counts only. `value: none`: no comment.) Typed Excel
cells go through `MiseCellText` first, exactly like the writer: a `date` becomes `YYYY-MM-DD` and is parsed by the recipe's
formats (so it is read only if the list has `%Y-%m-%d`, as in SQL), a `datetime` at midnight becomes its date text, and a
`datetime` with a time of day, a logical or a non-whole number gives `null` (SQL: no v1 format reads them).

**cast (D14 a and b).** `to` is `integer` or `decimal` (02 compile rules). `date` is a `parse_date` step; `text` and
`boolean` have no SQL compile rule yet, so the M emitter throws on them, like the SQL one must (cleaning-recipe rule 1).

| `number_format.label` | `groupChars` | `decimalChar` | Grammar (02) |
|---|---|---|---|
| `none` | `""` | `"."` | `[+-]?\d+(\.\d+)?` |
| `en` | `","` | `"."` | `[+-]?(\d{1,3}(,\d{3})+\|\d+)(\.\d+)?` |
| `eu` | `"."` | `","` | `[+-]?(\d{1,3}(\.\d{3})+\|\d+)(,\d+)?` |
| `space` | `" #(00A0)#(202F)"` (three characters, mixed in one value allowed) | `","` | `[+-]?(\d{1,3}([ \x{a0}\x{202f}]\d{3})+\|\d+)(,\d+)?` |
| `apostrophe` | `"'"` | `"."` | `[+-]?(\d{1,3}('\d{3})+\|\d+)(\.\d+)?` |

`MiseCanon` applies the grammar without regex: split the sign off; split on `decimalChar` (more than one → invalid); split
the integer part with `Text.SplitAny` on `groupChars`; every chunk must be ASCII digits, and with more than one chunk the
first has 1-3 digits and the others exactly 3; the fraction is digits only. It returns the canonical text
`[-]digits[.digits]` (a `+` is dropped) or `null`. `1,2,3`, `12,34,56`, `1  234` (two spaces), `1<U+2009>234`, `+-5`, `.5`,
`5.`, Arabic-Indic and full-width digits are `null` on both sides. `MiseExact` turns the canonical text into a number with
**no culture**: `Number.FromText(intDigits & fracDigits) / MisePow10{Text.Length(fracDigits)}`, where `MisePow10` is the list
of the 23 literals `1, 10, ..., 10000000000000000000000` written out in full (beyond 22 fraction digits it falls back to
`Number.Power(10, n)`, and that column is already flagged by row 1 of 5.5). For up to 15 digits this is the correctly
rounded double of the decimal text, the same double DuckDB's `DECIMAL` value has as `c::DOUBLE` (2,000,000 of 2,000,000,
5.1). ADR 0007 says M passes no culture argument for these columns; this helper passes none anywhere.

`MiseCast(prev, col, groupChars, decimalChar, toInteger)` does the per-file branch of ADR 0007 change two, the M half of
replay rule 7: it reads every cell once (`MiseNumCell` → `[n, whole]` or `null`), then sets the column type at refresh:
`Int64.Type` if `toInteger` and every non-null cell is whole (`MiseWholeText`: no fraction, or a fraction of zeros only,
which is `mise_whole`'s `[+-]?\d+(\.0+)?`), else `type number`. So next month's `2.5` in an `integer` column is `2.5` in
both `recipe.sql` (effective step `decimal`) and `recipe.pq`. The guard `mise_whole` exists in SQL for a cast forced on a
non-whole column; the recipe has no field for a forced integer cast in v1, so M has no such path, and adding one needs a
contract change on both sides. Typed Excel numbers are mirrored without text: a non-whole number with `decimalChar = ","`
is `null` (the writer's `1234.5` does not fit `eu` or `space`), every other number passes, `whole` = `Number.Mod(v, 1) = 0`.
A logical or date cell in a cast column is `null` (its writer text fits no grammar). The leading-zero rule (02 cast rule 4)
is a profiling decision: a column with `007` gets no `cast` step, and `expected_columns` keeps it as text, so neither
emitter sees it.

Column types (ADR 0007: `decimal` maps to `DECIMAL(p,s)` in SQL and `type number` in M):

| Recipe step | `recipe.sql` (effective step) | `recipe.pq` | Same cells? |
|---|---|---|---|
| `integer`, every value whole, ≤ 15 digits | `BIGINT` via `mise_whole` | `Int64.Type` | Yes |
| `integer`, some value not whole (a later file) | `DECIMAL(p,s)`, widened, reported | `type number` (Decimal number) | Yes (values); see 5.5 row 2 for sums |
| `integer` or `decimal` with more than 15 significant digits | `BIGINT` / `DECIMAL(p,s)` / `DECIMAL(p,0)` | `Int64.Type` / `type number` through a double | **No**, 5.5 row 1 |
| `decimal`, `p ≤ 15` | `DECIMAL(p,s)` | `type number` | Yes (values); see 5.5 row 2 for sums |
| after `fill` (median) or `cap_outliers` | `DOUBLE` | `type number` | Yes |

BI1's draft loaded decimals with `p ≤ 15` and `s ≤ 4` as `Currency.Type` (Fixed decimal number) for exact sums. That is
**dropped** to follow ADR 0007 (`type number`) until BI1 verifies the Power BI data types page (fixed decimal: 4 places,
19 digits, **[secondary]**). If it is verified, the upgrade is a refresh-time check in `MiseCast` (every value has at most 4
fraction digits) and an ADR 0007 amendment, not a silent change.

**dedupe.** All columns: `Table.Distinct(Table.Buffer(prev))`; key: `Table.Distinct(Table.Buffer(prev), {<keys>})`. SQL:
`QUALIFY row_number() OVER (PARTITION BY <keys, or every column except _mise_row> ORDER BY _mise_row) = 1 ORDER BY _mise_row`.
Both keep the first row in file order, treat NULLs as one group and compare case-sensitively (`Table.Distinct` **[memory]**,
QA checks it with the `dedupe_key_first` case). M has no `_mise_row`: its row order is the file order, and no M step reorders.

**Outlier fences (`flag_outliers`, `cap_outliers`).** On the rows of the previous step (after dedupe and every earlier
step), nulls removed, duplicates of a value kept:
`Vals = List.RemoveNulls(prev[c])`, `Q = if List.IsEmpty(Vals) then {null, null} else List.Percentile(Vals, {0.25, 0.75}, [PercentileMode = PercentileMode.ExcelInc])`,
`Lo = Q{0} - k * (Q{1} - Q{0})`, `Hi = Q{1} + k * (Q{1} - Q{0})`, the same arithmetic order as 02's `q1 - k*(q3-q1)`.
- flag: `Table.AddColumn(prev, "is_outlier_<c>", each if [c] = null or Lo = null then null else [c] < Lo or [c] > Hi, type logical)`;
  strict on both sides, so with `{0, 4, 4, 4, 8}` only 0 and 8 are flagged **[measured]**.
- cap: `Table.TransformColumns(prev, {{c, each if _ = null then null else List.Min({List.Max({_, Lo}), Hi}), type number}})`.
  NULL stays NULL (02 found that `LEAST`/`GREATEST` alone turned it into the fence; the SQL now has the same `CASE`).
- `recompute: true` (the default) computes the fences at every refresh, on the whole table, so report filters never move them.
  A pinned value is written as a literal.
The column must be numeric (a `cast` step earlier in the recipe); the emitter throws otherwise, as `c::DOUBLE` would fail.
Tableau's `{FIXED : PERCENTILE(...)}` is not covered here.

**fill (median).** `Vals = List.RemoveNulls(prev[c])`, `Med = if List.IsEmpty(Vals) then null else List.Percentile(Vals, 0.5, [PercentileMode = PercentileMode.ExcelInc])`,
then `Table.TransformColumns(prev, {{c, each if _ = null then Med else _, type number}})`, against
`COALESCE(c::DOUBLE, quantile_cont(c::DOUBLE, 0.5))`. **Not `List.Median`** and not `Table.ReplaceValue`: the percentile
call is the same function on both sides, and the explicit `if` does not depend on how `ReplaceValue` matches `null`.
An all-null column stays null and becomes `type number` / `DOUBLE` (02 rule 4).

**Other ops.** `rename` → `Table.RenameColumns(prev, {{"old", "new"}})`, `remove_columns` → `Table.RemoveColumns(prev, {...})`,
`fill` down / value and `remove_null_rows` have M text in 02's mapping table but **no SQL compile rule** in 02 yet. The M
emitter ships an op only when the SQL rule and a parity golden exist (cleaning-recipe rule 1), so until then these throw in
both emitters (5.5 row 10).

### 5.3 The interview 03 script, on the final contract

The same recipe as interview 03 and 02's re-run 2: `Order Date` day first (`source: user`), `Amount` `decimal` in `en`
format, `Order ID` and `Quantity` `integer` (`none` format), exact dedupe, fences on the deduplicated rows. On the fixture,
both engines give 14 rows, Total Amount 10,281.75, 2 outliers (48.00 and 9999.00) and the types `BIGINT`/`Int64.Type`,
`DATE`/`date`, text, `DECIMAL(6,2)`/`type number`, `BOOLEAN`/`logical`.

```m
// Mise recipe "sales_messy" (mise_recipe 1). Generated by Mise from your recipe, not by AI.
// Power Query > New Source > Blank Query > Advanced Editor: paste, then set FilePath.
let
    FilePath = "C:\data\sales_messy.csv",

    // ---- Mise helpers: the same rules as the macros at the top of recipe.sql ----
    // mise_trim: the 25 Unicode White_Space characters, removed from the start and the end only.
    MiseWhiteSpace = List.Transform({9..13, 32, 133, 160, 5760, 8192..8202, 8232, 8233, 8239, 8287, 12288}, Character.FromNumber),
    MiseTrim = (v as any) as any => if v is text then Text.Trim(v, MiseWhiteSpace) else v,
    // The text Mise's Excel writer gives a typed cell. CSV cells are already text.
    MiseIso = (d as date) as text =>
        Text.PadStart(Text.From(Date.Year(d)), 4, "0") & "-" & Text.PadStart(Text.From(Date.Month(d)), 2, "0")
        & "-" & Text.PadStart(Text.From(Date.Day(d)), 2, "0"),
    MiseCellText = (v as any) as any =>
        if v = null or v is text then v
        else if v is date then MiseIso(v)
        else if v is datetime and DateTime.Time(v) = #time(0, 0, 0) then MiseIso(DateTime.Date(v))
        else if v is logical then (if v then "true" else "false")
        else if v is number and Number.Mod(v, 1) = 0 and Number.Abs(v) < 1000000000000000 then Text.From(v)
        else v,
    // mise_num_<label>: the strict number grammar, then the canonical text "[-]digits[.digits]", or null. Never repaired.
    MiseIsDigits = (t as text) as logical => t <> "" and Text.Select(t, {"0".."9"}) = t,
    MiseCanon = (s as text, groupChars as text, decimalChar as text) as nullable text =>
        let
            sign = if Text.StartsWith(s, "-") or Text.StartsWith(s, "+") then Text.Start(s, 1) else "",
            parts = Text.Split(Text.Middle(s, Text.Length(sign)), decimalChar),
            groups = if groupChars = "" then {parts{0}} else Text.SplitAny(parts{0}, groupChars),
            frac = if List.Count(parts) = 2 then parts{1} else null,
            intOk = List.AllTrue(List.Transform(groups, MiseIsDigits)) and (List.Count(groups) = 1
                    or (Text.Length(groups{0}) <= 3 and List.AllTrue(List.Transform(List.Skip(groups, 1), (g) => Text.Length(g) = 3)))),
            ok = List.Count(parts) <= 2 and intOk and (frac = null or MiseIsDigits(frac))
        in
            if ok then (if sign = "-" then "-" else "") & Text.Combine(groups) & (if frac = null then "" else "." & frac) else null,
    // No culture: the digits as one integer, divided once by an exact power of ten.
    MisePow10 = {1, 10, 100, 1000, 10000, 100000, 1000000, 10000000, 100000000, 1000000000, 10000000000,
        100000000000, 1000000000000, 10000000000000, 100000000000000, 1000000000000000, 10000000000000000,
        100000000000000000, 1000000000000000000, 10000000000000000000, 100000000000000000000,
        1000000000000000000000, 10000000000000000000000},
    MiseExact = (c as text) as number =>
        let
            neg = Text.StartsWith(c, "-"),
            p = Text.Split(if neg then Text.Middle(c, 1) else c, "."),
            frac = if List.Count(p) = 2 then p{1} else "",
            scale = Text.Length(frac),
            n = Number.FromText(p{0} & frac) / (if scale <= 22 then MisePow10{scale} else Number.Power(10, scale))
        in
            if neg then -n else n,
    // mise_whole's test: no fraction, or a fraction of zeros only.
    MiseWholeText = (c as text) as logical => not Text.Contains(c, ".") or Text.Remove(Text.AfterDelimiter(c, "."), {"0"}) = "",
    MiseNumCell = (v as any, groupChars as text, decimalChar as text) as nullable record =>
        if v = null then null
        else if v is number then
            (if decimalChar = "," and Number.Mod(v, 1) <> 0 then null else [n = v, whole = Number.Mod(v, 1) = 0])
        else if v is text then
            (let c = MiseCanon(MiseTrim(v), groupChars, decimalChar) in if c = null then null else [n = MiseExact(c), whole = MiseWholeText(c)])
        else null,
    // cast: whole number only if every value in THIS file is whole, else decimal. Decided at every refresh, like Mise.
    MiseCast = (t as table, col as text, groupChars as text, decimalChar as text, toInteger as logical) as table =>
        let
            cells = List.Buffer(List.RemoveNulls(List.Transform(Table.Column(t, col), (v) => MiseNumCell(v, groupChars, decimalChar)))),
            colType = if toInteger and List.AllTrue(List.Transform(cells, (c) => c[whole])) then Int64.Type else type number
        in
            Table.TransformColumns(t, {{col, (v) => let c = MiseNumCell(v, groupChars, decimalChar) in if c = null then null else c[n], colType}}),
    // parse_date: strptime for %d %m %Y %b %B, literals and space. Year: exactly 4 digits, 1000 or later.
    MiseRun = (s as text, pos as number, chars as text) as text =>
        Text.Combine(List.FirstN(Text.ToList(Text.Middle(s, pos)), (ch) => Text.Contains(chars, ch))),
    MiseMonths = {"jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"},
    MiseMonthNames = {"january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"},
    MiseDateWith = (s as text, tokens as list) as nullable date =>
        let
            r = List.Accumulate(tokens, [pos = 0, d = null, m = null, y = null, ok = true], (st, tok) =>
                if not st[ok] then st else
                let
                    digits = MiseRun(s, st[pos], "0123456789"),
                    nd = Text.Length(digits),
                    word = Text.Lower(MiseRun(s, st[pos], "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ")),
                    gap = MiseRun(s, st[pos], " #(tab)#(lf)#(000B)#(000C)#(cr)")
                in
                    if tok = "%d" then (if nd >= 1 and nd <= 2 then st & [pos = st[pos] + nd, d = Number.FromText(digits)] else st & [ok = false])
                    else if tok = "%m" then (if nd >= 1 and nd <= 2 then st & [pos = st[pos] + nd, m = Number.FromText(digits)] else st & [ok = false])
                    else if tok = "%Y" then (if nd = 4 and Number.FromText(digits) >= 1000 then st & [pos = st[pos] + 4, y = Number.FromText(digits)] else st & [ok = false])
                    else if tok = "%b" then (if List.Contains(MiseMonths, word) then st & [pos = st[pos] + Text.Length(word), m = List.PositionOf(MiseMonths, word) + 1] else st & [ok = false])
                    else if tok = "%B" then (if List.Contains(MiseMonthNames, word) then st & [pos = st[pos] + Text.Length(word), m = List.PositionOf(MiseMonthNames, word) + 1] else st & [ok = false])
                    else if tok = " " then (if gap <> "" then st & [pos = st[pos] + Text.Length(gap)] else st & [ok = false])
                    else (if Text.Middle(s, st[pos], Text.Length(tok)) = tok then st & [pos = st[pos] + Text.Length(tok)] else st & [ok = false]))
        in
            if r[ok] and r[pos] = Text.Length(s) then (try #date(r[y], r[m], r[d]) otherwise null) else null,
    MiseDate = (v as any, formats as list) as nullable date =>
        let s = MiseCellText(v) in
        if s is text then List.First(List.RemoveNulls(List.Transform(formats, (f) => MiseDateWith(MiseTrim(s), f))), null) else null,

    // ---- Source ----
    Source = Csv.Document(File.Contents(FilePath), [Delimiter = ",", Encoding = 65001, QuoteStyle = QuoteStyle.Csv]),
    #"Promoted Headers" = Table.PromoteHeaders(Source, [PromoteAllScalars = true]),
    // Like Mise's replay: stop with a clear message if a recipe column is missing from this file.
    #"Check Columns" = let missing = List.Difference({"Order ID", "Order Date", "Customer", "Region", "Product", "Quantity", "Amount"},
            Table.ColumnNames(#"Promoted Headers")) in
        if List.IsEmpty(missing) then #"Promoted Headers"
        else error Error.Record("Mise", "These recipe columns are missing from the file: " & Text.Combine(missing, ", ")),
    // Mise reads an empty field as empty (null); Csv.Document reads it as "". Make them the same.
    #"Empty To Null" = Table.TransformColumns(#"Check Columns",
        List.Transform(Table.ColumnNames(#"Check Columns"), (c) => {c, each if _ = "" then null else _})),

    // ---- Recipe steps (one per recipe step, same ids as recipe.sql) ----
    #"s1 Trim" = Table.TransformColumns(#"Empty To Null",
        List.Transform({"Order Date", "Customer", "Region", "Product", "Amount"}, (c) => {c, each MiseTrim(MiseCellText(_))})),
    #"s2 Nullify Tokens" = Table.TransformColumns(#"s1 Trim",
        List.Transform(Table.ColumnNames(#"s1 Trim"), (c) =>
            {c, each let t = MiseCellText(_) in if t is text and List.Contains({"", "NA", "N/A", "null", "-", "#N/A"}, MiseTrim(t)) then null else _})),
    #"s3 Upper Region" = Table.TransformColumns(#"s2 Nullify Tokens",
        {{"Region", each let t = MiseCellText(_) in if t is text then Text.Upper(MiseTrim(t), "en-US") else _}}),
    // Dates in Order Date are read day first. You chose this in Mise (day_month_order: dmy, source: user).
    #"s4 Parse Order Date" = Table.TransformColumns(#"s3 Upper Region",
        {{"Order Date", each MiseDate(_, {{"%Y", "-", "%m", "-", "%d"}, {"%d", "/", "%m", "/", "%Y"}, {"%b", " ", "%d", " ", "%Y"}}), type date}}),
    // Order ID, Quantity: whole numbers if every value in this file is whole; otherwise decimals, never rounded.
    #"s5 Cast Order ID" = MiseCast(#"s4 Parse Order Date", "Order ID", "", ".", true),
    #"s6 Cast Quantity" = MiseCast(#"s5 Cast Order ID", "Quantity", "", ".", true),
    // Amount: number format en (1,234.5), read without any culture setting.
    #"s7 Cast Amount" = MiseCast(#"s6 Cast Quantity", "Amount", ",", ".", false),
    #"s8 Remove Duplicates" = Table.Distinct(Table.Buffer(#"s7 Cast Amount")),
    // Outlier fences on the same rows as recipe.sql: after s8, nulls removed, PERCENTILE.INC = DuckDB quantile_cont.
    AmountVals = List.RemoveNulls(#"s8 Remove Duplicates"[Amount]),
    AmountQ = if List.IsEmpty(AmountVals) then {null, null}
              else List.Percentile(AmountVals, {0.25, 0.75}, [PercentileMode = PercentileMode.ExcelInc]),
    AmountLo = AmountQ{0} - 1.5 * (AmountQ{1} - AmountQ{0}),
    AmountHi = AmountQ{1} + 1.5 * (AmountQ{1} - AmountQ{0}),
    #"s9 Flag Outliers Amount" = Table.AddColumn(#"s8 Remove Duplicates", "is_outlier_Amount",
        each if [Amount] = null or AmountLo = null then null else [Amount] < AmountLo or [Amount] > AmountHi, type logical)
in
    #"s9 Flag Outliers Amount"
```

Changes from BI1's draft: `MiseNumber` is split into `MiseCanon` + `MiseExact` + `MiseCast`, so the integer type is decided per
file and no culture argument is left; typed Excel cells go through `MiseCellText`; `Amount` is `type number`, not
`Currency.Type`; exact dedupe buffers its input like the key dedupe. Changes from interview 03 (BI1): no `Date.FromText` and no
culture for dates; the strict grammar instead of `Int64.From`/`Number.From`; the explicit trim set; `"" → null` and the column
check; empty columns guarded. Helpers are emitted only when a step uses them (here all of them except the XLSX-only paths,
which stay because `MiseDate` and the text ops call `MiseCellText`).

### 5.4 The seven SQL changes: all adopted by docs/02 (DP2)

BI1 proposed these to data-profiling-engineer; DP2 measured and adopted all seven ("Parity with Power Query M" in 02). The
M side above relies on each one.

| # | SQL change (as adopted) | M counterpart |
|---|---|---|
| 1 | `parse_date` and `cast` read `mise_trim(c)` | `MiseTrim` inside `MiseDate` and `MiseNumCell` |
| 2 | `mise_year_ok` per format | the `%Y` branch of `MiseDateWith`, tried per format |
| 3 | `mise_whole` = `TRY_CAST` of a value proven whole, after a per-file wholeness check (effective step) | `MiseWholeText` + the per-file branch in `MiseCast` (new in BI2, closes 02's open item) |
| 4 | `space` group = `[ \x{a0}\x{202f}]` in the grammar and the strip | `groupChars = " #(00A0)#(202F)"` with `Text.SplitAny` |
| 5 | `fill` and `cap` give `DOUBLE`; median = `quantile_cont(c::DOUBLE, 0.5)`; cap keeps NULL | `type number`; `List.Percentile(..., 0.5, ExcelInc)`; `if _ = null then null` |
| 6 | strict flag, NULL value → NULL flag | `[c] < Lo or [c] > Hi`, `null` guard |
| 7 | every dedupe keeps the first row by `_mise_row` and orders by it | `Table.Distinct(Table.Buffer(prev)[, keys])`, file order kept |

### 5.5 Where M and DuckDB can still differ

Everything not in this table is meant to be identical, and a parity golden (5.6) fails if it is not.

| # | Case | Why | Mitigation |
|---|---|---|---|
| 1 | More than 15 significant digits (integers of 16-18 digits, `DECIMAL(p > 15, s)`, and `p > 22` fraction digits) | M parses through a double (about 15 digits **[secondary]**); SQL keeps `BIGINT` / `DECIMAL` exact | Warning comment on the step when the recorded `precision` is above 15; the README flags the column. M cannot warn on a later file; Mise's replay does. No exact M path in v1. |
| 2 | Sums of decimal columns | SQL sums `DECIMAL` exactly; Power BI sums the doubles of `type number`, which can differ in the last binary digit | The README gives expected values at the displayed precision; QA compares at that precision. `Currency.Type` would make sums exact but is not verified (5.2 "cast"). |
| 3 | A value within 1 ulp of a fence | `List.Percentile`'s internal formula is not documented; DuckDB uses `lo + (hi - lo) × frac` | `fence_boundary` golden; QA compares the outlier count. |
| 4 | `ß` and the other characters where case mapping is not one-to-one | `mise_upper` keeps `ß` by construction; `Text.Upper(_, "en-US")` keeping `ß` is **[memory]**; DuckDB's single-character mapping vs .NET for the 24 characters in 02 is untested in M | Owner question in 02; the emitter comments any column with `ß`/`ẞ`; QA runs the 24-character vector in Power Query. |
| 5 | XLSX cells that the writer turns into text M cannot rebuild: a non-whole number in a text op or a date column, a `datetime` with a time of day in a text op | `MiseCellText` renders dates, logicals and whole numbers below 10^15 like the writer, but not the writer's shortest round-trip digits of a fraction or its `HH:MM:SS` | `typed_xlsx` golden; profiling flags mixed-type XLSX columns. In `cast` and `parse_date` columns these cells give the same `null` on both sides. |
| 6 | XLSX structure: blank or repeated headers, serial 60, a used range with trailing formatted-empty rows, displayed scale | 02 "Excel files" (a)-(e); `Table.PromoteHeaders` naming is **[memory]** | `Check Columns` stops loudly when names differ; XLSX golden; QA manual list. |
| 7 | Replay outside Mise (refresh in Power BI next month) | M cannot stop and ask. A date that contradicts the saved order or a value outside the stored number format becomes `null` on both sides, but nobody is asked; an `integer` column that becomes decimal changes type without a message | README: replay new files in Mise first, and compare Power Query's "Column quality" (empty %) with the counts Mise shows. A strict mode that raises a cell error is a roadmap option. |
| 8 | An all-missing column in an `integer` cast | M: `List.AllTrue({})` is `true`, so `Int64.Type` **[memory]**; SQL: `bool_and` over no rows is NULL, and 02 does not say which type the effective step takes | Proposed: "every non-missing value is whole" is true when there are none, so `BIGINT` (data-profiling-engineer to confirm); `int_empty_column` golden. Values are NULL either way. |
| 9 | A leading U+FEFF: in a value, or a UTF-8 BOM before the first header | DuckDB keeps it inside a value (it is not in the trim set) and strips the file BOM; `Csv.Document` dropping the BOM is **[memory]** | `Check Columns` fails loudly on a header that keeps it; values with U+FEFF are the same in both (only the JS Arrow decoder drops it, in the UI). |
| 10 | Ops with M text but no SQL compile rule yet: `fill` value / down, `remove_null_rows`, `standardize_case` with a mapping, `cast` to `text` / `boolean` | No pair to compare | Both emitters throw until 02 adds the SQL and a parity golden exists. |
| 11 | All **[memory]** and **[search]** M functions (5.1) | Not checked on Microsoft Learn or in Power BI Desktop | BI1 verification; QA's manual Power Query run of every parity case before each release. |

Not differences (checked or by construction): ASCII-only digits (Arabic-Indic and full-width digits are NULL in both),
exact-case token matching (`IN` and `List.Contains`), quoted-empty CSV fields, runs of ASCII white space inside dates,
English month names in any case, 31 February (NULL in both), `+5` (5 in both), `-0` (0), `5.00` in an integer column (5),
2.5 in an integer column on a later file (2.5, decimal, in both).

### 5.6 How the parity goldens cover this

Folders are `tests/golden/parity/<case>/{input.csv, recipe.json, recipe.sql, recipe.pq, expected.csv}` (docs/09 §6).
`expected.csv` holds DuckDB's cells, one canonical text per cell: dates `YYYY-MM-DD`, numbers as the shortest round-trip
text of `c::DOUBLE`, booleans `true`/`false`, NULL as an empty unquoted field, plus a header row of logical types.

Four checks, three of them in CI:
1. **SQL (CI):** the SQL emitter's text equals `recipe.sql`, and running it in DuckDB gives `expected.csv`.
2. **M text (CI):** the M emitter's text equals `recipe.pq` (byte-identical, emitted twice, pure).
3. **M algorithm (CI):** a JavaScript mirror of the M helpers (`MiseTrim`, `MiseCanon`, `MiseExact`, `MiseWholeText`,
   `MiseCast`, `MiseDateWith`, `MiseCellText`, the fences) runs on each `input.csv` and must give `expected.csv`, plus the
   360 number, 29 trim and 58 date vectors from BI1. A test pins a hash of the emitted helper block, so a change to the
   M helpers fails until the mirror is updated with it.
4. **Power Query (manual, QA and owner, each release):** paste `recipe.pq`, load `input.csv`, export the result and compare
   it with `expected.csv`; record it in `tests/golden/parity/expected-from-pq.md`. This is the only check of the
   **[memory]** functions.

| Rule or difference | Case (docs/09 name, or **new** = proposed to QA) | Covered by checks |
|---|---|---|
| Date order from the recipe, both orders (D13) | `date_dmy`, `date_mdy` (`05/11/2026`) | 1-4 |
| Contradicting replay value; zod rejects both orders in one list | `date_contradiction` | 1, zod unit test |
| Month names in any case | `date_month_names` | 1-4 |
| Year guard per format (`5/11/26`, `5/11/0000`, `5/11/1000`, `29/02/2028`) | **new** `date_year_guard` | 1-4 |
| Dates padded with NBSP, U+3000, U+202F | **new** `date_padding` | 1-4 |
| `en` and `eu` stripping, no culture | `num_en`, `num_eu` | 1-4 |
| Bad groups are NULL, never repaired (`1,2,3`, `12,34,56`) | `num_bad_groups` | 1-4 |
| `space` group with NBSP and U+202F, thin space rejected | **new** `num_space_groups` | 1-4 |
| Integer per file: next file with `2.5` stays decimal (row 8's empty column too) | `int_vs_decimal`, **new** `int_empty_column` | 1-4 |
| Leading zeros keep text | `leading_zeros` | 1-4 (no `cast` step in either) |
| Trim set: tab, NBSP, U+2028, U+3000; inner spaces kept; `TRIM_CHARS` rendered the same | `trim_set` | 1-4, plus the `TRIM_CHARS` unit test |
| Tokens compared after trim (`" N/A "`), exact case (`n/a` kept) | **new** `nullify_padded` | 1-4 |
| Upper case, Vietnamese, `ß`, the 24-character vector (row 4) | **new** `upper_sharp_s` | 1, 2; 4 decides `ß` |
| Exact dedupe keeps the first row in file order | `dedupe_stable` | 1-4 |
| Key dedupe: first row, NULL keys as one group, case-sensitive | **new** `dedupe_key_first` | 1-4 |
| IQR fences, strict flag, cap keeps NULL, `fill` median as `DOUBLE` | `outlier_caps`, **new** `fill_cap_double` | 1-4 |
| Value on a fence (row 3) | **new** `fence_boundary` | 1, 3; 4 decides |
| More than 15 digits (row 1), decimal sums (row 2) | **new** `big_numbers` | 1, 2 (warning comment); 4 records the difference |
| Typed Excel cells (rows 5, 6) | **new** `typed_xlsx` (an `.xlsx` input) | 1-3; 4 |
| The interview 03 script (5.3) | `sales_messy` in `tests/golden/sales_messy/` | 1-4 (14 rows, 10,281.75, 2 outliers) |

## Decisions

- **Power Query M parity (D13, D14, ADR 0007; aligned with docs/02 DP2 by BI2):** `recipe.pq` uses generated helpers,
  one per `recipe.sql` macro (5.2): `MiseTrim` (the 25 `TRIM_CHARS`, ends only), `MiseDate` (the recipe's formats in
  order, 4-digit year per format), `MiseCanon` + `MiseExact` (strict grammar by `number_format`, no culture argument
  anywhere), `MiseCast` (integer only if every value in the refreshed file is whole, else decimal: the per-file branch
  of ADR 0007), `MiseCellText` (typed Excel cells read like the SheetJS writer). There is no `Date.FromText`, no
  default `Text.Trim` and no culture-based parsing. Decimals load as `type number` (ADR 0007); `Currency.Type` waits
  for BI1's verification. `recipe.pq` is compiled from the recipe steps and decides file-dependent types at refresh;
  `recipe.sql` from the effective steps. The remaining differences are in 5.5, flagged in the kit README, and each has
  a parity golden (5.6).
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
- Text.Trim (list of single characters; seen through search summaries on 2026-12-11, page not opened): https://learn.microsoft.com/en-us/powerquery-m/text-trim
- Date.FromText (Format and Culture options; seen through search summaries on 2026-12-11): https://learn.microsoft.com/en-us/powerquery-m/date-fromtext
- List.Percentile (PercentileMode.ExcelInc): https://learn.microsoft.com/en-us/powerquery-m/list-percentile
- Power BI data types (fixed decimal 4 places / 19 digits, decimal number 15 digits; seen only through forum and book quotes): https://learn.microsoft.com/en-us/power-bi/connect-data/desktop-data-types
- Unicode `White_Space` (25 code points): https://www.unicode.org/Public/UCD/latest/ucd/PropList.txt
- Measured 2026-12-11: DuckDB-WASM 1.32.0 in headless Chromium (strptime, upper, read_csv empty fields, quantile_cont, TRY_CAST), plus the JS mirror of BI1's M helpers (360 number, 29 trim, 58 date cases identical; to re-run on the BI2 helpers in Phase B).
- Checked 2026-12-11 (BI2, Node): the `MiseExact` construction `Number(I & F) / 10^len(F)` equals `parseFloat` on 2,000,000 random values of up to 15 digits. No web page was re-fetched for BI2.
