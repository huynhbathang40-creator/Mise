# 0002: Engine worker API

Status: accepted
Date: 2026-12-11

## Context
D0 and D9 put all file processing in DuckDB-WASM, single-threaded, in a Web Worker. Interview 01
named phone memory as the top risk: XLSX parsing plus DuckDB tables can push iPhone Safari over its
limit, and Safari then kills the tab without warning. D8 sets soft limits (50 MB CSV / 10 MB XLSX on
mobile) that the UI shows before upload. D13 adds a step where the user confirms the day/month order
of ambiguous date columns before Auto-Clean. Profiling, Auto-Clean, the dashboard, insight facts and
the Starter Kit all need the same loaded table. ADR 0001 puts the worker in `src/engine/`, with no
React and no network, and its contract in `src/contracts/worker.ts`.

## Decision
We will run one dedicated module worker, `src/engine/worker.ts`, which owns the DuckDB instance and
every table for the session. The app talks to it only through `src/app/engine-client.ts`. The wire
format is a small typed RPC, not a proxy library: a request is
`{v: 1, id, method, params}` and the worker answers with any number of `{id, progress: {stage, done, total}}`
messages and then exactly one `{id, ok: true, result}` or `{id, ok: false, error: {code, message, details}}`.
The handler is a plain function from request to response, so it is unit-tested in Node without a
worker.

The version 1 methods are `init` (loads the self-hosted DuckDB bundle; returns the engine and API
versions), `inspectFile` (sheets, detected delimiter, encoding and number format), `loadFile`
(file bytes as a transferred `ArrayBuffer`, plus delimiter, sheet and header row), `profile`
(returns a `Profile`: column profiles, issues, the Health Score breakdown of ADR 0006, the detected
number format and the list of ambiguous date columns of D13), `previewRows` (at most 200 rows of the
current or a named step), `checkSchema` (a recipe's `expected_columns` against the loaded file),
`applyRecipe` (runs the steps and returns per-step before/after counts and a new `Profile`),
`goToStep` (undo and redo), `aggregate` (a `DashboardSpec` in, chart-ready aggregates out),
`insightFacts` (facts plus the SQL that produced each one), `buildKit` (kit files out as transferred
`ArrayBuffer`s plus a `KitManifest`), `dispose` and `reset`.

The error codes are a closed list in `src/contracts/worker.ts`: `FILE_TOO_LARGE`, `UNSUPPORTED_FILE`,
`PARSE_FAILED`, `OUT_OF_MEMORY`, `NEEDS_DATE_ORDER` (a recipe reaches `applyRecipe` with an ambiguous
date column whose order is not recorded; the engine never guesses, D13), `SCHEMA_MISMATCH`,
`BAD_RECIPE`, `BAD_PARAMS` (params that fail their schema: a client bug; added in Phase B wave 0 with
`src/contracts/worker.ts`), `UNKNOWN_METHOD` and `VERSION_MISMATCH`.

We will keep memory flat. File bytes are transferred, never copied. XLSX is converted to CSV in one
pass and the workbook is dropped before DuckDB reads it. The engine keeps only the current and the
previous step tables; older steps are rebuilt from the recipe when the user goes back. The app saves
the recipe to IndexedDB after every applied step, so a crash costs a replay, not the user's work.
Results that cross to the main thread are aggregates, profiles and previews of at most 200 rows; whole
tables only leave the worker inside `buildKit`, as the user's own download. The size check runs in the
app before the bytes are read and again in `loadFile`.

There is no in-place cancel, because a single-threaded DuckDB query cannot be interrupted from
outside. Cancel means terminate the worker, start a new one, reload the file and replay the saved
recipe. The client treats the worker's `error` and `messageerror` events and a request that outlives
its timeout as a crash and shows a plain message with "Reload file". `init` compares the API version
of the client and the worker; a mismatch (a stale service-worker cache) returns `VERSION_MISMATCH` and
the app reloads.

## Consequences
The main thread stays responsive, the file exists once in memory, and every feature shares one loaded
table. Every method has a typed contract and can be tested without a browser, which is a little more
code than calling DuckDB directly. Preview rows are the one place where user rows reach the main
thread; they go to the screen and nowhere else, and the `InsightPayload` contract has no field that
can hold them (ADR 0001). Cancel is slow on big files because it replays the recipe; that is the
honest price of the single-threaded build. Deleting older step tables makes "go back three steps" a
replay instead of an instant switch.

Follow-ups: data-profiling-engineer implements the worker and the handler tests in Phase B, with the
interview 02 CSV as the first fixture. frontend-engineer implements `engine-client.ts` and the crash
and reload screens. qa-engineer adds E2E runs at the D8 limits on the iPhone and Pixel profiles.

## Alternatives considered
Comlink was considered; it is small and well known, but its proxies hide transfer and error semantics,
and a hand-written envelope is about as short and easier to test. Running DuckDB on the main thread was
rejected because parsing freezes input on phones. One worker per feature was rejected because each
would load its own copy of the file. Keeping every step table for instant undo was rejected because of
the memory budget on iPhone. The multi-threaded DuckDB build was rejected by D9.
