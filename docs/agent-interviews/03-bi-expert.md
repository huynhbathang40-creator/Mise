# Interview 03: bi-expert (Minh)

## Question

> @agent-bi-expert For that cleaned sales data, show the star schema you would suggest, five DAX measures, the same five as Tableau calculated fields, and the Power Query M script that replays the cleaning recipe.

## Answer

Minh (the bi-expert agent) replayed Linh's cleaning recipe in DuckDB and got the same 14 rows and 2 outliers. They built the star schema there and computed the expected measure values from it. **None of the DAX, Tableau formulas or M code has been checked in Power BI or Tableau, since neither can run here.** Nothing was committed.

## 1. Star schema
```
Dim_Customer (1) ─┐
Dim_Region   (1) ─┼──< Fact_Sales (14) >── (1) Dim_Date (365, marked as date table)
Dim_Product  (1) ─┘
```
Each dimension links to many fact rows, and filters flow one way, from dimension to fact.

- **Fact_Sales:** Order ID, DateKey (yyyymmdd), CustomerKey, RegionKey, ProductKey, Quantity, Amount (2 blanks), is_outlier_Amount.
- **Dim_Customer:** 6 rows. The blank customer becomes `(Unknown)`.
- **Dim_Region:** NORTH, SOUTH. **Dim_Product:** Cake, Coffee, Tea.
- **Dim_Date:** every day of 2026, with Year, Quarter, Month number, month names in English and Vietnamese ("Tháng 11"), Week, Day and IsWeekend.

## 2. Five DAX measures
```
Total Amount = SUM ( 'Fact_Sales'[Amount] )                                   // #,0.00
Orders = DISTINCTCOUNT ( 'Fact_Sales'[Order ID] )                             // #,0
Amount per Order = DIVIDE ( [Total Amount], [Orders] )                        // #,0.00
Amount % of Region Total =
    DIVIDE ( [Total Amount], CALCULATE ( [Total Amount], ALL ( 'Dim_Region' ) ) )  // 0.0%
Total Amount MTD = TOTALMTD ( [Total Amount], 'Dim_Date'[Date] )              // #,0.00
```
- **Why month-to-date:** all the data is in November 2026, so a year-over-year measure would only show blanks.
- **Amount per Order:** this divides by all 14 orders, including the 2 with no Amount.

## 3. The same five as Tableau calculated fields

| Name | Formula | Compute using |
|---|---|---|
| Total Amount | `SUM([Amount])` | |
| Orders | `COUNTD([Order ID])` | |
| Amount per Order | `IIF(COUNTD([Order ID]) = 0, NULL, SUM([Amount]) / COUNTD([Order ID]))` | |
| Amount % of Region Total | `SUM([Amount]) / MIN({ EXCLUDE [Region] : SUM([Amount]) })` | Put Region in the view |
| Total Amount MTD | `RUNNING_SUM(SUM([Amount]))` | Exact-date Day of [Order Date]; restart every Month |

- **% of Region Total:** a Region filter changes this total in Tableau but not in Power BI. When comparing the two tools, don't filter Region.
- **Month-to-date:** turn on "Show Missing Values" to see days with no orders.

## 4. Power Query M replaying the recipe
```m
let
    FilePath = "C:\data\sales_messy.csv",
    Source = Csv.Document(File.Contents(FilePath), [Delimiter=",", Encoding=65001, QuoteStyle=QuoteStyle.Csv]),
    #"Promoted Headers" = Table.PromoteHeaders(Source, [PromoteAllScalars=true]),
    #"s1 Trim" = Table.TransformColumns(#"Promoted Headers",
        {{"Order Date", Text.Trim, type text}, {"Customer", Text.Trim, type text}, {"Region", Text.Trim, type text},
         {"Product", Text.Trim, type text}, {"Amount", Text.Trim, type text}}),
    Tokens = {"", "NA", "N/A", "null", "-", "#N/A"},
    #"s2 Nullify Tokens" = Table.TransformColumns(#"s1 Trim",
        List.Transform({"Order Date", "Customer", "Region", "Product", "Quantity", "Amount"},
            (c) => {c, each if List.Contains(Tokens, _) then null else _, type nullable text})),
    #"s3 Upper Region" = Table.TransformColumns(#"s2 Nullify Tokens", {{"Region", Text.Upper, type nullable text}}),
    ParseDate = (t as nullable text) as nullable date =>
        if t = null then null else
        List.First(List.RemoveNulls(List.Transform({"yyyy-M-d", "d/M/yyyy", "MMM d yyyy"},
            (f) => try Date.FromText(t, [Format = f, Culture = "en-US"]) otherwise null)), null),
    #"s4 Parse Order Date" = Table.TransformColumns(#"s3 Upper Region", {{"Order Date", ParseDate, type nullable date}}),
    #"s5 Cast Order ID" = Table.TransformColumns(#"s4 Parse Order Date", {{"Order ID", each try Int64.From(_, "en-US") otherwise null, Int64.Type}}),
    #"s6 Cast Quantity" = Table.TransformColumns(#"s5 Cast Order ID", {{"Quantity", each try Int64.From(_, "en-US") otherwise null, Int64.Type}}),
    #"s7 Cast Amount" = Table.TransformColumns(#"s6 Cast Quantity", {{"Amount", each try Number.From(_, "en-US") otherwise null, type nullable number}}),
    #"s8 Remove Duplicates" = Table.Distinct(#"s7 Cast Amount"),
    AmountVals = List.RemoveNulls(#"s8 Remove Duplicates"[Amount]),
    AmountQ = List.Percentile(AmountVals, {0.25, 0.75}, [PercentileMode=PercentileMode.ExcelInc]),
    AmountLo = AmountQ{0} - 1.5 * (AmountQ{1} - AmountQ{0}),
    AmountHi = AmountQ{1} + 1.5 * (AmountQ{1} - AmountQ{0}),
    #"s9 Flag Outliers Amount" = Table.AddColumn(#"s8 Remove Duplicates", "is_outlier_Amount",
        each if [Amount] = null then null else [Amount] < AmountLo or [Amount] > AmountHi, type nullable logical)
in
    #"s9 Flag Outliers Amount"
```

**How each recipe step maps:**
- **Steps s1–s3:** one M step each, matching the SQL. The placeholder list includes "", because Power Query reads a blank field as "".
- **s4, dates:** each format is tried in the recipe's order, so `05/11/2026` becomes 5 November.
- **s5–s7, types:** written as `try … otherwise null`, which behaves like SQL `TRY_CAST`.
- **s8, duplicates:** removed across all columns, as in the recipe.
- **s9, outliers:** the normal range is worked out again on the deduplicated rows, with the same percentile method as DuckDB.

**Where M and DuckDB can disagree** (none of these cases occurs in this file):
- **Decimals into whole numbers:** DuckDB turns "2.5" into 3, and M turns it into 2.
- **Thousands separators:** DuckDB reads "1,234" as blank, and M reads it as 1234.
- **Trim:** `Text.Trim` removes more kinds of whitespace than DuckDB's `trim`.
- **Month names:** DuckDB reads lowercase month names ("nov"); Minh hasn't checked whether M does.
- **Unverified functions:** the `Date.FromText` options and `Int64.From` rounding come from Minh's memory and haven't been checked against Microsoft's documentation.

## 5. Expected values (computed in DuckDB on the 14 cleaned rows)

| Measure | Total | NORTH | SOUTH |
|---|---|---|---|
| Total Amount | 10,281.75 | 10,143.00 | 138.75 |
| Orders | 14 | 8 | 6 |
| Amount per Order | 734.41 | 1,267.88 | 23.13 |
| Amount % of Region Total | 100.0% | 98.7% | 1.3% |

**Month-to-date running total for November:**

| Date | Total Amount MTD |
|---|---|
| Nov 1 | 25.50 |
| Nov 4 | 49.50 |
| Nov 7 | 135.00 |
| Nov 11 | 243.75 |
| Nov 12 | 10,242.75 |
| Nov 15 to month end | 10,281.75 |

A card with no date filter shows a blank for Total Amount MTD, because it uses the last month in Dim_Date, which is December. Without the two outliers, Total Amount would be 234.75, so the 9999 order dominates every number above.

## Suggested next steps
- **qa-engineer:** paste the M, DAX and Tableau fields into Power BI Desktop and Tableau Public with this CSV, and check that the numbers match section 5.
- **software-architect and data-profiling-engineer:** decide how "2.5" becomes a whole number, how "1,234" is read, and what trim removes, so the SQL and the M give the same result.
- **meta-agent:**
  - Add the missing DuckDB Python package to the test harness. One example fails without it, and Minh only got it to pass by installing the package by hand.
  - Add knowledge notes, with sources, for the M date and number functions.

Want me to save this to `docs/agent-interviews/03-bi-expert.md` and push to main, like the first two?
