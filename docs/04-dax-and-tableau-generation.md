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

Zip in the browser with **fflate** (small, fast, streaming) or JSZip. Never upload.

## 5. Power Query M: the same results as recipe.sql (D13, D14)

`powerbi/recipe.pq` replays the recipe in Power Query. D14 requires the **same result as `recipe.sql` on the same
file**: every cell, every NULL and the same row count. This section is the M side of the recipe contract in
[02](02-browser-data-engine.md) ("Ambiguous dates", "Numbers", "Trim") and ADR 0007. The emitter is TypeScript
templates in `src/gen/m/` (Phase B). No LLM writes any of it.

### 5.1 What was checked, and how (2026-12-11)

| Source | Status |
|---|---|
| Microsoft Learn (`learn.microsoft.com`) | **Blocked** in this environment (DNS refused). The public source repo `MicrosoftDocs/query-docs` on GitHub was blocked too. |
| Microsoft Learn, through web search result summaries (the page itself was not opened) | `Text.Trim(text as nullable text, optional trim as any)`: `trim` is **a single character or a list of single characters** and replaces the default white-space set. Docs example `Text.Trim(_, {"#", "@"})`. Multi-character strings in the list raise an error. `Date.FromText(text, optional options)`: options record with `Format` and `Culture`. Without `Format` it parses "best effort", and `Culture` changes `MMM` names. Marked **[search]** below. |
| `knowledge/bi-expert/docs/power-query-m-reference.md` (Learn, 2026-12-10) | `List.Percentile` with `PercentileMode.ExcelInc` (the default) = Excel `PERCENTILE.INC`. `Csv.Document` options. `Table.TransformColumnTypes` with `Currency.Type` uses `Currency.From`. Marked **[verified]**. |
| Forums and books quoting the Power BI data types page (the Microsoft page itself was not reached) | Fixed decimal number = 4 digits after the separator and 19 significant digits (like SQL `decimal(19,4)`). Decimal number = floating point, 15 significant digits. Marked **[secondary]**. |
| Real DuckDB-WASM 1.32.0 (the harness version) in headless Chromium | Every DuckDB behaviour below. Marked **[measured]**. |
| A line-by-line JavaScript mirror of the M helpers below, run against DuckDB on the same inputs | Number grammar: **360 of 360** cases identical (5 formats × whole/decimal × 36 values, incl. `1,2,3`, `.5`, `5.`, `+-5`, Arabic-Indic and full-width digits, NBSP and U+202F groups, padded values). Trim: **29 of 29** (all 25 code points plus U+200B, U+FEFF, U+0008, inner spaces). Dates: **58 of 58**, under the two SQL changes in 5.4. This proves the *algorithm* is the same. It does **not** prove that Power Query runs the M the same way; that needs Power BI Desktop (QA, manual). Scratch script: `/tmp/claude-0/s/592286597493/scratchpad/bi1/m3.mjs` (not in the repo, may be cleared). |
| From memory, **not verified** | `Character.FromNumber`, `Text.SplitAny`, `Text.Select(t, {"0".."9"})`, `List.FirstN` with a condition, `List.Accumulate`, record merge `&`, `#date` raising an error on 31 February, the `#(000B)` escape, the `Number.FromText` culture argument, the `Text.Upper` culture argument and what it does with `ß`, `Table.Distinct` keeping the first row, what `List.Percentile` returns on an empty list (guarded anyway), `and`/`or` short-circuiting. Marked **[memory]**. |

### 5.2 Rules, one per recipe field

**Source (CSV).** `Csv.Document` returns `""` for an empty field. DuckDB `read_csv(all_varchar=true)` returns NULL for
both an empty and a quoted-empty (`""`) field, and keeps `" "` as a space **[measured]**. So M has an
`Empty To Null` step right after the headers. A `Check Columns` step stops with a clear error if a recipe column is
missing, the M version of replay rule 1 ("schema check first").

**trim (D14 c).** `MiseTrim = (v) => if v is text then Text.Trim(v, MiseWhiteSpace) else v`, where `MiseWhiteSpace` is
the 25 code points built from their numbers, so they can be read next to the SQL macro's hex list:
`List.Transform({9..13, 32, 133, 160, 5760, 8192..8202, 8232, 8233, 8239, 8287, 12288}, Character.FromNumber)`.
`Text.Trim` takes a list of single characters **[search]**. The default set is never used. If QA finds that a
Power BI Desktop version rejects the list form, the safe fallback is the same set with `Text.TrimStart` /
`Text.TrimEnd` (also documented with the optional `trim` argument **[memory]**). If that also fails, a
`List.Accumulate` loop that drops end characters while `List.Contains(MiseWhiteSpace, ...)` is true needs only basic
list and text functions. All 25 characters are in the BMP, so there are no surrogate-pair issues.
`nullify_tokens`, `standardize_case`, `parse_date` and `cast` all call `MiseTrim` first, as the SQL calls `mise_trim`.

**parse_date (D13).** The order comes **only from `formats`**, which already encode the user's confirmed
`day_month_order`. M never uses a culture to decide day or month, and it **does not use `Date.FromText`**:
without `Format` it parses "best effort" **[search]**, a community thread reports versions where `Format` was not
honoured, and an ignored `Format` is the silent guess D13 forbids. Instead the emitter turns each `strptime` format
into a token list. A small helper (`MiseDateWith`, below) mirrors DuckDB's `strptime` for exactly the subset Mise
emits. Formats are mapped one by one, in the recipe's order, and the first that parses wins, like DuckDB's list form.

| `strptime` token | DuckDB behaviour **[measured]** | M helper |
|---|---|---|
| `%d`, `%m` | 1-2 digits (`5/1/2026` = 5 January), `005` fails, `0` fails | 1-2 ASCII digits; `#date` rejects 0 and 31 February → `null` |
| `%Y` | **1-4 digits**: `5/11/26` → year **0026**, `5/11/226` → 0226, `0000` → 1 BC; 5 digits fail | exactly 4 digits and ≥ 1000 (with the SQL guard in 5.4) |
| `%b` | English abbreviations, any case (`nov`, `NOV`); `November` and `Sept` fail | `List.PositionOf` in `{"jan".."dec"}` after `Text.Lower`; no culture |
| `%B` | English full names, any case; `Nov` fails | the same with the full names |
| space in the format | one or more ASCII white-space characters (space, tab, LF, VT, FF, CR); NBSP and U+2003 fail; `Nov4` fails | a run of ≥ 1 of those 6 characters |
| `/` `-` `.` `,` and other literals | exact | exact (`Text.Middle` compare) |
| anything else (`%y`, `%H`, `%j`, ...) | n/a | **the emitter throws**: not emitted in v1 (two-digit years and times are out of scope in 02) |

Each `parse_date` step in M gets a comment from the recipe record: `// Dates in Order Date are read day first.
You chose this in Mise (day_month_order: dmy, source: user).` (wording from `docs/ux/01-date-order-confirmation.md`).
Cells that are already a `date` (Excel source) pass through; a `datetime` becomes its date.

**cast (D14 a and b).** `MiseNumber(v, groupChars, decimalChar, wholeOnly)` applies the strict grammar from 02
**without regex**: split the sign off, split on the decimal character at most once (else invalid), split the integer
part on the group characters (`Text.SplitAny`, because `space` has three: U+0020, U+00A0, U+202F). The first chunk
must have 1-3 digits and every other chunk exactly 3, and the fraction must be digits only. Then it builds the
canonical text (`-1234.5`) and calls `Number.FromText(canonical, "en-US")`. The canonical text has no group
characters and always uses `.`, so the culture cannot change the result. Anything that does not fit becomes `null`.
It is **never repaired**: `1,2,3` and `12,34,56` are `null`, not 123 or 123456, as in SQL.

| `number_format.label` | `groupChars` | `decimalChar` |
|---|---|---|
| `none` | `""` | `"."` |
| `en` | `","` | `"."` |
| `eu` | `"."` | `","` |
| `space` | `" #(00A0)#(202F)"` | `","` |
| `apostrophe` | `"'"` | `"."` |

Type and precision, from `to`, `precision` (`p`) and `scale` (`s`). Values are never rounded:

| Recipe | M | Power BI column | Same as DuckDB? |
|---|---|---|---|
| `to: integer`, ≤ 15 digits | `MiseNumber(_, G, D, true)`, `Int64.Type` | Whole number | Yes. A non-whole value (`2.5`) gives `null`, never 2 or 3. |
| `to: integer`, 16-18 digits (`BIGINT`) | the same | Whole number | **No**: the parse goes through a double (15-17 digits). The emitter writes a warning comment and the README flags the column. |
| `to: integer`, > 18 digits (`DECIMAL(p,0)`) | `type number` | Decimal number | **No**, as above. |
| `to: decimal`, `p ≤ 15` and `s ≤ 4` | `MiseNumber(_, G, D, false)`, **`Currency.Type`** | **Fixed decimal number** | Yes, and sums are exact like DuckDB `DECIMAL` sums. Fixed decimal keeps 4 places and 19 digits **[secondary]**, so `s ≤ 4` means nothing is rounded on load. |
| `to: decimal`, `p ≤ 15`, `s > 4` | `type number` | Decimal number (double) | Values: yes. Sums: may differ in the last binary digit from DuckDB's exact `DECIMAL` sum. Compare at the displayed precision. |
| `to: decimal`, `p > 15` | `type number` | Decimal number | **No**: about 15 significant digits **[secondary]**. Flagged. |
| after `fill` (median) or `cap_outliers` | `type number` | Decimal number | Yes, if the SQL column is `DOUBLE` too (5.4). A median or a fence can have more than 4 decimals, so `Currency.Type` would round it on load. |

The fixed-decimal ceiling is about 9.2 × 10^14. If DuckDB's `sum(abs(c))` for the column reaches it, the emitter uses
`type number` instead and flags it. Excel cells that are already numbers pass through; with `wholeOnly` a non-whole
number gives `null`.

**Outlier fences (flag and cap).** The fences are computed on **the same rows as the SQL**: the table produced by the
previous step (after dedupe and every earlier step), nulls removed, duplicates of a value kept.
`List.Percentile(Vals, {0.25, 0.75}, [PercentileMode=PercentileMode.ExcelInc])` = `quantile_cont(c::DOUBLE, ...)`
**[verified]**, and `knowledge/bi-expert/examples/02` passes. DuckDB interpolates as `lo + (hi - lo) × frac`
**[measured]** (`{1.1, 2.2, 3.3, 10}` → q1 `1.9250000000000003`, bit-for-bit the JS result). The flag is strict on
both sides (`c < Lo or c > Hi`), and `null` when the value or the fences are null. An empty column is guarded to
`{null, null}` instead of relying on `List.Percentile`'s behaviour with an empty list **[memory]**.
`fill (median)` uses `List.Percentile(Vals, 0.5, [PercentileMode=PercentileMode.ExcelInc])`, **not `List.Median`**,
so it is identical to `quantile_cont(c, 0.5)` by construction (02's mapping table says `List.Median`; see 5.4).
Fences are computed at refresh time on the whole table, so report filters do not move them. Tableau's
`{FIXED : PERCENTILE(...)}` is not covered here, and its interpolation is not verified.

**standardize_case.** `Text.Upper(MiseTrim(_), "en-US")` vs `upper(mise_trim(c))`. A fixed culture avoids the
Turkish-i problem. Vietnamese works the same: DuckDB `upper('đường Hà Nội')` = `ĐƯỜNG HÀ NỘI` **[measured]**.
See 5.4 for `ß`.

### 5.3 The interview 03 script, on the new contract

The same recipe as interview 03 and 02's re-run: `Order Date` day first (`source: user`), `Amount`
`DECIMAL(6,2)` in `en` format, `Order ID` and `Quantity` integers, fences on the deduplicated rows. The expected
values in interview 03 section 5 do not change (Total Amount 10,281.75, 14 rows, 2 outliers). `Currency.Type` keeps
`Amount` exact.

```m
// Mise recipe "sales_messy" (mise_recipe 1). Generated by Mise from your recipe, not by AI.
// Power Query > New Source > Blank Query > Advanced Editor: paste, then set FilePath.
let
    FilePath = "C:\data\sales_messy.csv",

    // ---- Mise helpers: the same rules as recipe.sql (mise_trim, number grammar, date formats) ----
    MiseWhiteSpace = List.Transform({9..13, 32, 133, 160, 5760, 8192..8202, 8232, 8233, 8239, 8287, 12288}, Character.FromNumber),
    MiseTrim = (v as any) as any => if v is text then Text.Trim(v, MiseWhiteSpace) else v,
    MiseIsDigits = (t as text) as logical => t <> "" and Text.Select(t, {"0".."9"}) = t,
    MiseRun = (s as text, pos as number, chars as text) as text =>
        Text.Combine(List.FirstN(Text.ToList(Text.Middle(s, pos)), (ch) => Text.Contains(chars, ch))),
    MiseNumber = (v as any, groupChars as text, decimalChar as text, wholeOnly as logical) as nullable number =>
        if v = null then null
        else if v is number then (if wholeOnly and v <> Number.Round(v, 0) then null else v)
        else let
            s = MiseTrim(Text.From(v)),
            sign = if Text.StartsWith(s, "-") or Text.StartsWith(s, "+") then Text.Start(s, 1) else "",
            parts = Text.Split(Text.Middle(s, Text.Length(sign)), decimalChar),
            groups = if groupChars = "" then {parts{0}} else Text.SplitAny(parts{0}, groupChars),
            frac = if List.Count(parts) = 2 then parts{1} else null,
            intOk = MiseIsDigits(groups{0}) and (List.Count(groups) = 1 or (Text.Length(groups{0}) <= 3
                    and List.AllTrue(List.Transform(List.Skip(groups, 1), (g) => MiseIsDigits(g) and Text.Length(g) = 3)))),
            ok = List.Count(parts) <= 2 and intOk and (frac = null or MiseIsDigits(frac)),
            whole = frac = null or Text.Remove(frac, {"0"}) = "",
            canonical = (if sign = "-" then "-" else "") & Text.Combine(groups) & (if frac = null then "" else "." & frac)
        in
            if not ok or (wholeOnly and not whole) then null else Number.FromText(canonical, "en-US"),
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
        if v = null then null else if v is date then v else if v is datetime then DateTime.Date(v)
        else List.First(List.RemoveNulls(List.Transform(formats, (f) => MiseDateWith(MiseTrim(Text.From(v)), f))), null),

    // ---- Source ----
    Source = Csv.Document(File.Contents(FilePath), [Delimiter = ",", Encoding = 65001, QuoteStyle = QuoteStyle.Csv]),
    #"Promoted Headers" = Table.PromoteHeaders(Source, [PromoteAllScalars = true]),
    // Like Mise's replay: stop with a clear message if a recipe column is missing from this file.
    #"Check Columns" = let missing = List.Difference({"Order ID", "Order Date", "Customer", "Region", "Product", "Quantity", "Amount"},
            Table.ColumnNames(#"Promoted Headers")) in
        if List.IsEmpty(missing) then #"Promoted Headers"
        else error Error.Record("Mise", "These recipe columns are missing from the file: " & Text.Combine(missing, ", ")),
    // DuckDB reads an empty field as empty (null); Csv.Document reads it as "". Make them the same.
    #"Empty To Null" = Table.TransformColumns(#"Check Columns",
        List.Transform(Table.ColumnNames(#"Check Columns"), (c) => {c, each if _ = "" then null else _})),

    // ---- Recipe steps (one per recipe step, same ids as recipe.sql) ----
    #"s1 Trim" = Table.TransformColumns(#"Empty To Null",
        List.Transform({"Order Date", "Customer", "Region", "Product", "Amount"}, (c) => {c, MiseTrim, type text})),
    #"s2 Nullify Tokens" = Table.TransformColumns(#"s1 Trim",
        List.Transform(Table.ColumnNames(#"s1 Trim"), (c) =>
            {c, each if _ is text and List.Contains({"", "NA", "N/A", "null", "-", "#N/A"}, MiseTrim(_)) then null else _})),
    #"s3 Upper Region" = Table.TransformColumns(#"s2 Nullify Tokens",
        {{"Region", each if _ is text then Text.Upper(MiseTrim(_), "en-US") else _, type text}}),
    // Dates in Order Date are read day first. You chose this in Mise (day_month_order: dmy, source: user).
    #"s4 Parse Order Date" = Table.TransformColumns(#"s3 Upper Region",
        {{"Order Date", each MiseDate(_, {{"%Y", "-", "%m", "-", "%d"}, {"%d", "/", "%m", "/", "%Y"}, {"%b", " ", "%d", " ", "%Y"}}), type date}}),
    #"s5 Cast Order ID" = Table.TransformColumns(#"s4 Parse Order Date", {{"Order ID", each MiseNumber(_, "", ".", true), Int64.Type}}),
    #"s6 Cast Quantity" = Table.TransformColumns(#"s5 Cast Order ID", {{"Quantity", each MiseNumber(_, "", ".", true), Int64.Type}}),
    // Amount: number format en (1,234.5), DECIMAL(6,2) -> Fixed decimal number, nothing rounded.
    #"s7 Cast Amount" = Table.TransformColumns(#"s6 Cast Quantity", {{"Amount", each MiseNumber(_, ",", ".", false), Currency.Type}}),
    #"s8 Remove Duplicates" = Table.Distinct(#"s7 Cast Amount"),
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

Changes from interview 03: no `Date.FromText` and no culture for dates (the format order is `dmy` because the user
chose it); `Int64.From`/`Number.From` with a culture are replaced by the strict grammar, so `2.5` is never 2 and
`1,234` is never 1234 in a format where it is not valid; trim uses the explicit set; `"" → null` and the column
check are new; `Amount` is `Currency.Type`; empty columns are guarded. Helpers are emitted only when a step uses them.
Values in names and lists are escaped with the M rule (`"` → `""`, step names `#"..."`).

### 5.4 What the SQL side must do for this to hold (proposals to data-profiling-engineer, ADR 0007)

1. **`parse_date` and `cast` read `mise_trim(c)`**, not `c`. DuckDB `strptime` quietly accepts ASCII spaces at the
   ends but not NBSP (`5/11/2026` + U+00A0 is NULL **[measured]**), and the number grammar rejects any padding.
   M trims inside both helpers, so the two agree even when the recipe has no `trim` step for that column.
2. **Guard the year per format:** `COALESCE(g(try_strptime(x, 'f1')), g(try_strptime(x, 'f2')), ...)` with
   `g(t) = CASE WHEN year(t) BETWEEN 1000 AND 9999 THEN t END`. Without it, `5/11/26` becomes year 26 and
   `5/11/0000` becomes 1 BC in SQL **[measured]**, while 02 says two-digit years are not read. The guard is per
   format (not around the list) so a later format can still match, as in M. With items 1 and 2, the 58 date cases
   are identical.
3. **Guard the integer cast:** `CAST(CASE WHEN regexp_full_match(v, '[+-]?\d+(\.0+)?') THEN regexp_replace(v, '\.0+$', '') END AS BIGINT)`,
   so a non-whole value in a column the recipe calls `integer` (a later file) is NULL, not rounded:
   `TRY_CAST('2.5' AS BIGINT)` is 3 **[measured]**.
4. **The `space` group** in SQL is the class `[ \x{a0}\x{202f}]` in the regex and in `regexp_replace(..., 'g')`
   (used in the 360-case comparison).
5. **Column type after `fill` (median) and `cap_outliers` is `DOUBLE`** (M uses `type number`). The median fill uses
   `quantile_cont(c::DOUBLE, 0.5)`, and the M mapping in 02 changes from `List.Median` to `List.Percentile(..., 0.5, ExcelInc)`.
6. **Outlier flag** is `c::DOUBLE < lo OR c::DOUBLE > hi` (strict), NULL when `c` is NULL.
7. **Key dedupe keeps the first row in file order:** `QUALIFY row_number() OVER (PARTITION BY key ORDER BY _mise_row) = 1`.
   In M: `Table.Distinct(Table.Buffer(prev), {"Key"})`. That `Table.Distinct` keeps the first row is **[memory]**;
   QA checks it.

### 5.5 Cases where M and DuckDB can still differ

| # | Case | Why | Mitigation |
|---|---|---|---|
| 1 | Numbers with more than 15 significant digits (integers of 16-18 digits, `DECIMAL(p>15)`) | the Power BI double holds about 15 digits **[secondary]**; the M parse goes through a double | the emitter warns in a comment and in the README; there is no exact M path in v1 |
| 2 | Decimals with more than 4 places, and any column after `fill`/`cap` | Decimal number (double) sums can differ in the last binary digit from DuckDB's exact `DECIMAL` sum | the README gives values at the displayed precision; QA compares at that precision |
| 3 | A value exactly on a fence (± 1 ulp) | `List.Percentile`'s internal formula is not documented; DuckDB uses `lo + (hi-lo)·frac` | golden fixture with a value on a fence; QA compares the outlier count |
| 4 | `ß` in `standardize_case` | DuckDB `upper('ß')` = `ẞ` (U+1E9E) **[measured]**; .NET-style upper casing keeps `ß` **[memory]** | proposal: SQL `replace(upper(x), 'ẞ', 'ß')` once QA confirms what Power Query does; until then the emitter flags columns that contain `ß` |
| 5 | XLSX sources | `Excel.Workbook` gives typed cells (numbers, dates, logicals); SQL sees SheetJS text | the helpers pass typed numbers and dates through; a fixed SheetJS export setting (raw values, ISO dates) is needed for parity; owner: data-profiling-engineer; an XLSX golden fixture is needed |
| 6 | Headers that are padded, blank or duplicated | DuckDB and `Table.PromoteHeaders` may name them differently **[memory]** | `Check Columns` fails loudly instead of silently; golden fixture needed |
| 7 | A replay outside Mise (new month, refreshed in Power BI) | M cannot stop and ask like Mise's replay screen. A date that contradicts the saved order, or `2.5` in an integer column, becomes `null`, as in SQL, but nobody is asked | the README tells the user to check Power Query's "Column quality" (empty %) against the counts Mise shows, and to replay new files in Mise first. A "strict mode" that raises a cell error is a roadmap option. |
| 8 | Any SQL proposal in 5.4 not adopted | the measured differences return (two-digit years, padded values, `2.5` → 3) | ADR 0007 / data-profiling-engineer |
| 9 | All **[memory]** functions | not checked against Microsoft Learn (blocked) or in Power BI Desktop (not available here) | QA manual run of this script in Power BI Desktop on `sales_messy.csv` plus the 360/58/29-case vectors as a CSV fixture |

Not differences (checked): ASCII-only digits in both (Arabic-Indic and full-width digits are `null` in both), exact-case
token matching (`List.Contains` vs `IN`), quoted-empty CSV fields, and white space inside dates (runs of ASCII white
space in both). A value that **starts** with U+FEFF keeps it in DuckDB (`length` 2) but loses it when read into
JavaScript (the Arrow string decoder drops a leading BOM), which matters only for values shown in the UI.

## Decisions

- **Power Query M parity (D13, D14):** `recipe.pq` uses generated helpers (`MiseTrim`, `MiseNumber`, `MiseDate`)
  that mirror `recipe.sql`'s rules exactly. There is no culture-based parsing, no `Date.FromText` and no default
  `Text.Trim`. Decimals with `p ≤ 15` and `s ≤ 4` load as Fixed decimal (`Currency.Type`). The remaining
  differences are listed in 5.5 and flagged in the kit README.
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
- Measured 2026-12-11: DuckDB-WASM 1.32.0 in headless Chromium (strptime, upper, read_csv empty fields, quantile_cont, TRY_CAST), plus the JS mirror of the M helpers (360 number, 29 trim, 58 date cases identical).
