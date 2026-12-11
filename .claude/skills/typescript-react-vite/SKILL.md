---
name: typescript-react-vite
description: "Mise's front-end stack: Vite + TypeScript (strict) + React, project layout, state, routing and code conventions."
when_to_use: "Use when writing or reviewing any front-end or Function TypeScript code."
user-invocable: false
---

# TypeScript + React + Vite (decision D9)

- TypeScript `strict: true`, `noUncheckedIndexedAccess`; ESLint + Prettier; no `any` without a comment.
- Layout (ADR 0001): `src/contracts/` (types + zod only) · `src/engine/` (worker: DuckDB, SheetJS, profiling,
  recipe runner; no React, no network) · `src/gen/` (pure emitters: SQL, M, DAX, Tableau, kit) · `src/insights/` ·
  `src/charts/` · `src/ui/` (presentational components) · `src/app/` (public routes `/`, `/clean`, `/dashboard`,
  `/kit`, `/learn`; store; **all network code in `src/app/api/`**, supabase-js only in `auth.ts`) ·
  `src/agents/` (console UI, own `agents.html` entry, ADR 0003) · `src/locales/` · `netlify/functions/` · `tests/`.
- Worker API: the typed `{v, id, method, params}` RPC of ADR 0002 (not Comlink); transfer `ArrayBuffer`s; never
  block the UI thread.
- State: React state + a small store (Zustand or context); persisted bits (recipes, dashboards,
  settings) in IndexedDB via `idb`.
- Routing: React Router with lazy routes; the dashboard and kit generators are code-split.
- Validation at boundaries with **zod** (recipe import, Function inputs/outputs).
- No secrets in the client: **never** create `VITE_*` variables for keys (Vite inlines them).
- Performance: code-split ECharts/SheetJS/DuckDB; precache in the service worker; Lighthouse
  performance budget on mobile.
- Tests: Vitest + Testing Library for components; see `test-engineering`.
