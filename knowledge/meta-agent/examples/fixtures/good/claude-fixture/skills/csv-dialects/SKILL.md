---
name: csv-dialects
description: "Detect CSV delimiter, quote, encoding and header row for Mise."
when_to_use: "Use when reading or reviewing CSV import code, or when a file imports with one column."
user-invocable: false
---

# CSV dialects
1. Sniff the first 64 KB: count `,` `;` `\t` `|` outside quotes; pick the most consistent per line.
2. Decode UTF-8 first; on replacement characters retry Windows-1258, then Windows-1252.
3. Details and fixtures: `knowledge/data-profiling-engineer/docs/duckdb-wasm.md`.
