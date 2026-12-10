# SheetJS reference notes (docs.sheetjs.com)

Retrieved: 2026-12-10

## Reading files
Source: https://docs.sheetjs.com/docs/api/parse-options
- `XLSX.read(data, opts)` parses the data and returns a workbook. `readFile` does **not** work in web browsers.
- Input type: `Uint8Array` / `ArrayBuffer` are detected automatically. Pass `type: "string"` for JS strings from
  `readAsText`, and `"binary"` for binary strings. A string with no `type` is assumed to be Base64.
- Options Mise uses:
  | Option | Default | Use |
  |---|---|---|
  | `dense` | false | `true` builds dense worksheets, which are more efficient in modern browsers |
  | `cellDates` | false | `true` turns date codes into JS `Date` cells (type `d`). Otherwise dates are numbers with a date format. |
  | `sheets` | all | parse only the chosen sheet (an index or a case-insensitive name), which saves memory |
  | `bookSheets` | false | `true` parses **only the sheet names**. Use it for a fast sheet picker. |
  | `sheetRows` | 0 | parse only the first N rows. Use it for a quick preview or header detection. |
  | `nodim` | false | `true` ignores self-reported ranges, which fixes files from non-compliant exporters |
  | `raw` | false | for CSV/HTML/PRN only: when `true`, every value stays a string and Excel-style value guessing is off |
  | `codepage` | — | legacy encodings for CSV without a BOM (needs the codepage library) |
  | `UTC` | true | text dates and times are parsed as UTC |
  | `WTF` | false | `true` stops suppressing sheet parse errors (useful in tests) |
- Excel's locale date format (code 14) is shown as `m/d/yy` (en-US) unless `dateNF` overrides it.
- File type is guessed from the first bytes, so a mislabelled extension still parses.
- Encrypted XLSX (AES) is not supported in the Community Edition; it throws. Show a friendly
  "password-protected files are not supported" message.
- `raw: true` matters for CSV: Excel-style guessing turns strings like `SEPT1` into dates. Mise sends CSV to DuckDB
  (not through SheetJS), so this only matters if SheetJS ever parses text.

## Installation
Source: https://docs.sheetjs.com/docs/getting-started/installation/frameworks
- The official docs install from the SheetJS CDN tarball (`https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`).
  The npm registry copy (`xlsx@0.18.5`) is old.
- **This session's network blocks `cdn.sheetjs.com`**, so the examples ran on `xlsx@0.18.5`. The `read` /
  `utils.sheet_to_csv` / `utils.aoa_to_sheet` API used here is the same in both versions. The production app must vendor 0.20.3
  (or later) from the CDN and test it again.

## Utilities used by Mise
Source: https://docs.sheetjs.com/docs/api/utilities (page not re-read on 2026-12-10; each call below is
exercised by `../examples/02-xlsx-to-duckdb.mjs`, which passed)
- `XLSX.utils.sheet_to_csv(ws, { FS: ',', RS: '\n', blankrows: false, dateNF: 'yyyy-mm-dd' })` gives CSV text for DuckDB.
- `XLSX.utils.sheet_to_json(ws, { header: 1, range: n })` gives an array of rows, which is useful for header-row detection.
- `XLSX.utils.aoa_to_sheet` / `book_new` / `book_append_sheet` / `XLSX.write(wb, {type:'array', bookType:'xlsx'})`
  are used in tests to build fixture workbooks.
