---
name: mobile-performance
description: "Mobile performance and memory budgets for Mise on iPhone Safari and Android Chrome: file-size limits, worker memory, rendering."
when_to_use: "Use when handling large files, measuring load/parse times, or debugging crashes and jank on phones."
user-invocable: false
---

# Mobile performance and memory

- **Soft limits (D8), shown in the UI:** mobile 50 MB CSV / 10 MB XLSX; desktop ~500 / 50 MB.
  Over the limit: warn and offer "profile a sample of the first N rows".
- iOS Safari kills tabs that use too much memory (no catchable error): keep memory low —
  stream CSV via file handles, avoid copying buffers, drop intermediate tables when not needed,
  terminate and re-create the worker after export.
- XLSX expands several times in memory (SheetJS loads the whole workbook): use `dense: true`,
  read only the chosen sheet.
- Rendering: SVG charts on mobile, ≤ 60 trend points, top-N limits, virtualized tables
  (render ~50 rows), lazy routes.
- Budgets (to verify in QA): first load ≤ 3 s on a mid-range phone over 4G (excluding the cached
  DuckDB bundle), profile of a 10 MB CSV ≤ 5 s, interaction latency (INP) ≤ 200 ms.
- Measure on real devices + Playwright device profiles with CPU throttling; record results in
  `docs/` and adjust the soft limits if measurements say so (owner decision to change D8).
