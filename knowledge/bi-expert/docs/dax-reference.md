# DAX reference notes (Microsoft Learn)

Retrieved: 2026-12-10

## DIVIDE
Source: https://learn.microsoft.com/en-us/dax/divide-function-dax
- Syntax: `DIVIDE(<numerator>, <denominator> [,<alternateresult>])`
- Performs division and returns the alternate result, or `BLANK()`, on division by 0.
- `alternateresult` is optional. Without it, division by zero returns BLANK. It **must be a constant**.
- Works in calculated columns, calculated tables, measures and visual calculations.
- Examples from the docs: `DIVIDE(5,2)` = 2.5; `DIVIDE(5,0)` = BLANK; `DIVIDE(5,0,1)` = 1.
- Best practice page: https://learn.microsoft.com/en-us/dax/best-practices/dax-divide-function-operator
  Use DIVIDE when the denominator can be zero or BLANK, instead of the `/` operator.

## SAMEPERIODLASTYEAR
Source: https://learn.microsoft.com/en-us/dax/sameperiodlastyear-function-dax
- Syntax: `SAMEPERIODLASTYEAR(<dates> or <calendar>)`
- For a date column, it returns a single-column table of dates shifted one year back in the current context.
- It is equivalent to `DATEADD(dates, -1, year)`.
- `dates` can be a date/time column reference, a table expression that returns one date column, or a Boolean expression (with the same constraints as CALCULATE).
- Not supported in DirectQuery mode inside calculated columns or RLS rules. Discouraged in visual calculations.
- Docs example (prior-year sales):
  `= CALCULATE(SUM(ResellerSales_USD[SalesAmount_USD]), SAMEPERIODLASTYEAR(DateTime[DateKey]))`
- Special behaviour: when the selection includes the last two days of a month, it uses
  "extension" semantics and extends to the end of the month. For example, Feb 27–28 2009 → Feb 27–29 2008.
- Calendar-based time intelligence (newer feature) can shift Feb 29 differently than classic time intelligence.

## Rules Mise derives from these pages
- Every ratio measure uses `DIVIDE`. YoY uses `CALCULATE([M], SAMEPERIODLASTYEAR('Dim Date'[Date]))`.
- Time intelligence needs a date column from a proper date table, so Mise always generates a
  contiguous `Dim_Date`.
- Related: time intelligence functions https://learn.microsoft.com/en-us/dax/time-intelligence-functions-dax
