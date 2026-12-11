# Mise module boundaries (the rules examples/01 enforces)

Sources: **docs/adr/0001-module-boundaries-and-contracts.md** (the table below, status **accepted**, 2026-12-11),
ADR 0003 (`src/agents/` is its own HTML entry), ADR 0005 (the privacy-critical folders are on the Agent Console
deny list), docs/decisions.md D0 (browser-only processing), D17 (optional accounts, Supabase client in the
browser). Imports are read with the TypeScript `preProcessFile` API
(https://github.com/microsoft/TypeScript/wiki/Using-the-Compiler-API), retrieved 2026-12-10.
Updated 2026-12-11 for ADR 0001 (adds `src/contracts`, `src/gen`, `src/ui`, `src/agents`).

| Area | Holds | May import | Must not |
|---|---|---|---|
| `src/contracts/` | Versioned types + zod schemas only | `zod`, other contract files | any other `src/` area, React, DOM/worker globals, network APIs, runtime side effects |
| `src/engine/` | The worker: DuckDB-WASM, SheetJS, profiling, Health Score, recipe runner, facts, kit build | `src/contracts`, `src/gen`, `@duckdb/duckdb-wasm`, `xlsx` | React, `src/app`, `src/ui`, `src/agents`, network APIs (user rows live here) |
| `src/gen/` | Pure emitters: SQL, M, DAX, Tableau, kit README | `src/contracts` only | every other import (packages too, DuckDB included), network APIs, clocks and randomness: `Date.now`, `new Date()` with no argument, `Math.random`, `crypto.randomUUID` |
| `src/insights/` | Payload builder (PII mask, small cells), digit validator, EN/VI templates | `src/contracts`, `src/locales`; `src/engine` **types only** (`import type`) | `src/app`, runtime imports from `src/engine`, network APIs |
| `src/charts/` | Chart auto-pick, ECharts option builders | `src/contracts`, `echarts` | `src/app`, network APIs |
| `src/ui/` | Presentational React components, design tokens | `react`, `src/locales` | `src/app` (incl. stores), `src/engine`, `src/agents`, network APIs |
| `src/app/` | Public routes, store, worker client, IndexedDB | everything in `src/` except `src/agents` | network calls outside `src/app/api/` |
| `src/app/api/` | The only browser network code | `src/contracts`; `@supabase/supabase-js` **only in `auth.ts`** | requests to anything but same-origin `/api/*` and the Supabase auth endpoint of ADR 0003 |
| `src/agents/` | The `/agents` console UI (`agents.html` entry) | `src/ui`, `src/contracts`, `src/locales`, `src/app/api/agents.ts`, `src/app/api/auth.ts` | `src/engine`, `src/insights`, the public store; **no file outside `src/agents/` imports it** |
| `netlify/functions/` | Thin, validated Functions and `_lib/` | own helpers, SDKs, zod, **`src/contracts/**` only** | any other `src/` area |

Why:
- The privacy promise is structural. If the engine cannot call the network, no refactor can make user rows leave
  the browser by accident; only `src/app/api/`, `src/insights/` and `src/contracts/insight.ts` need a privacy
  review, and all three are on the console deny list (ADR 0005).
- `src/gen` is deterministic: same contract in, byte-identical text out, timestamps passed in as arguments. That
  is what makes golden files possible. `src/engine` may call `src/gen`; `src/gen` never calls back.
- `src/contracts` is the one `src/` area Functions may import, so one zod schema checks the insights payload in
  the browser and in the Function (two copies would drift, and drift there is a privacy bug). It stays shared
  only while it depends on nothing but `zod`.
- The regex network scan cannot see a library that calls `fetch` internally, so only `src/app/api/` may import
  a package that does network I/O (today only `@supabase/supabase-js`); the CSP (ADR 0003) is the runtime backstop.

Not checked by example 01 (left to review or a later check): "no runtime side effects" in `src/contracts`, DOM
globals in `src/contracts`/`src/gen`, the exact Supabase origin in `auth.ts`.
