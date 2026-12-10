# 0001: Engine runs in one module worker behind a typed request/response contract

Status: accepted
Date: 2026-12-10

## Context
Decision D1 says every file is processed in the browser with DuckDB-WASM, single-threaded, in a
worker. Phones have little memory: a 50 MB CSV must not be copied between threads, and the main
thread must stay responsive while DuckDB parses. Several features (Health Score, Auto-Clean,
recipes, insights, the dashboard) need the same loaded table. The privacy promise (D2) is easiest
to keep if code that touches user rows cannot reach the network at all.

## Decision
We will run one dedicated module worker, `src/engine/worker.ts`, that owns the DuckDB instance and
the loaded tables for the whole session. The UI talks to it only through `src/engine/client.ts`,
which sends `{id, method, params}` and receives `{id, ok, result | error}`. File bytes are sent as a
transferred `ArrayBuffer`. Results are aggregates and small previews (at most 200 rows), never whole
tables. The engine imports no UI code and calls no network API; `01-check-boundaries.mjs` enforces
this in CI.

## Consequences
The main thread stays responsive and memory holds one copy of the file. Features share one loaded
table instead of re-parsing. Every engine method needs a typed contract and a test, which costs a
little more code. A worker crash loses the session's tables, so the UI must offer "reload file".
Only `src/app/api/` needs a privacy review for network calls.

## Alternatives considered
DuckDB on the main thread was rejected because parsing blocks input for seconds on phones. One
worker per feature was rejected because each would load its own copy of the file.
