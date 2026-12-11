# Power Query M reference notes (Microsoft Learn)

Retrieved: 2026-12-10

## Table.TransformColumnTypes
Source: https://learn.microsoft.com/en-us/powerquery-m/table-transformcolumntypes
- Syntax: `Table.TransformColumnTypes(table as table, typeTransformations as list, optional culture as any) as table`
- `typeTransformations`: `{ column name, type value }`, or a list of these for several columns.
  **A missing column raises an error**, unless `culture` is a record with
  `MissingField = MissingField.UseNull` or `MissingField.Ignore`.
- `culture` can be text (`"en-US"`, `"vi-VN"`) or a record `[Culture="fr-FR", MissingField=MissingField.UseNull]`.
- Valid types: `any`, number types, `text`, date/time/datetime/datetimezone/duration, `logical`, `binary`
  (not list/record/table/function). For each column the matching `.From` function is applied
  (for example `Currency.Type` → `Currency.From`).
- Docs example: converting a date to text with `"fr-FR"` gives `"24/03/2024"`. The culture decides how values are read and written.
  The culture silently decides day/month order and separators. **Superseded for Mise by D13/D14 and ADR 0007
  (2026-12-11):** recipe columns are parsed **without** a culture argument; the date order comes from
  `day_month_order` and separators from `number_format`, so SQL and M cannot disagree.

## List.Percentile
Source: https://learn.microsoft.com/en-us/powerquery-m/list-percentile
- Syntax: `List.Percentile(list as list, percentiles as any, optional options as nullable record) as any`
- `percentiles` is a number in 0.0–1.0, which returns one value, or a list of numbers, which returns a list.
- Option `PercentileMode`:
  - `PercentileMode.ExcelInc` (**the default**) is the same as Excel `PERCENTILE.INC`.
  - `PercentileMode.ExcelExc` is the same as `PERCENTILE.EXC`.
  - `PercentileMode.SqlCont` / `PercentileMode.SqlDisc` match SQL Server `PERCENTILE_CONT` / `PERCENTILE_DISC`.
- Docs examples: `List.Percentile({5, 3, 1, 7, 9}, 0.25)` → `3`;
  `List.Percentile({5,3,1,7,9}, {0.25,0.5,0.75}, [PercentileMode=PercentileMode.ExcelExc])` → `{2, 5, 8}`.
- Mise: DuckDB `quantile_cont` = linear interpolation = PERCENTILE.INC = ExcelInc (the default).
  This settles the *(verify)* in docs/02. We emit `[PercentileMode=PercentileMode.ExcelInc]` explicitly anyway,
  for readability. `examples/02-iqr-fences-match-power-query.py` checks the numbers.

## Csv.Document
Source: https://learn.microsoft.com/en-us/powerquery-m/csv-document
- Syntax: `Csv.Document(source as any, optional columns as any, optional delimiter as any, optional extraValues as nullable number, optional encoding as nullable number) as table`
- Options-record form: `[Delimiter=",", Columns=..., Encoding=65001, CsvStyle=CsvStyle.QuoteAfterDelimiter, QuoteStyle=QuoteStyle.Csv]`.
  - Encoding default 65001 (UTF-8).
  - `QuoteStyle.Csv` (default) keeps quoted line breaks inside the value. `QuoteStyle.None` ends the row at any line break.
  - `CsvStyle.QuoteAfterDelimiter` (default): quotes are only significant right after a delimiter.
- Docs example: `Table.PromoteHeaders(Csv.Document(csv))` turns the first row into headers.
- Mise source step: `Csv.Document(File.Contents(FilePath), [Delimiter=",", Encoding=65001, QuoteStyle=QuoteStyle.Csv])`,
  then `Table.PromoteHeaders(..., [PromoteAllScalars=true])`.
