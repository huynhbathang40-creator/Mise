# Mise module boundaries (the rules examples/01 enforces)

Sources: docs/07-architecture.md (repo layout), docs/decisions.md D0–D2 (browser-only processing,
Functions only for Claude/GitHub/World Bank), TypeScript `preProcessFile` API used to read imports
(https://github.com/microsoft/TypeScript/wiki/Using-the-Compiler-API), retrieved 2026-12-10.

| Module | May import | Must not |
|---|---|---|
| `src/engine/` (worker) | engine, duckdb-wasm, xlsx | `react`, `src/app`, any network API (`fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `sendBeacon`): user data lives here |
| `src/insights/` | engine **types**, i18n | `src/app`, network APIs except through `src/app/api` |
| `src/charts/` | echarts | `src/app`, network |
| `src/app/` | everything in src | — ; the only network calls live in `src/app/api/` and go to same-origin `/api/*` |
| `netlify/functions/` | their own helpers, zod, SDKs | anything in `src/` (keeps browser code out of Functions and vice-versa) |

Why: the privacy promise is structural. If the engine can't call the network, no refactor can make
user rows leave the browser by accident; only `src/app/api/` needs a privacy review.
