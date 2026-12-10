---
name: file-parsing
description: "Parse messy CSV and Excel files in the browser for Mise: delimiters, encodings, header rows, SheetJS for XLSX."
when_to_use: "Use when handling file input (picker, drag-drop, share target), CSV dialects, encodings, Excel sheets or header detection."
user-invocable: false
---

# File parsing (CSV, Excel)

- **CSV:** DuckDB's sniffer detects delimiter, quote, header and types. Also handle: `;` delimiters
  with decimal comma (common in VN/EU exports), UTF-8 with BOM, UTF-16 (Excel "Unicode text"),
  Windows-1258/1252 fallbacks (detect with a small decoder pass; re-encode to UTF-8 before DuckDB).
- **Excel:** SheetJS CE **0.20.3 from `https://cdn.sheetjs.com/`** (vendored tarball; the npm
  registry copy is stale). In the worker: `XLSX.read(buf, {dense: true, cellDates: true})`.
  Sheet picker when there are several sheets. `sheet_to_csv` → `db.registerFileText`.
  DuckDB's `excel` extension does **not** read workbooks in the browser.
- **Header detection:** messy exports have title rows, merged headers, blank rows. Pick the first
  row where most cells are non-empty strings and the next rows are type-consistent; let the user
  override. Record `header_row` and `sheet` in the recipe `source`.
- **Size gates (D8):** check `file.size` before reading; show the soft limits (50 MB CSV / 10 MB XLSX
  on mobile) in the drop zone and in errors. XLSX expands several times when unzipped.
- **Entry points:** `<input type="file" accept=".csv,.xlsx,.xls">` and drag-drop always work
  (iOS has no share target). Android `share_target` and desktop `file_handlers` are extras.
- Files never leave the device: no upload, no Function call with file bytes.
- Test fixtures: semicolon + decimal comma, BOM, title rows, mixed date formats (dd/mm vs mm/dd),
  Vietnamese diacritics in headers and values, empty trailing columns, huge single column.
