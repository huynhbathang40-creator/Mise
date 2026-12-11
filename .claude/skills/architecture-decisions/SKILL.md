---
name: architecture-decisions
description: "Write architecture decision records (ADRs) and run design reviews for Mise within the fixed owner decisions."
when_to_use: "Use when making or reviewing a structural choice (module boundaries, data flow, contracts, new dependency, new Function)."
user-invocable: false
---

# Architecture decisions and design reviews

## Fixed by the owner (docs/decisions.md): do not re-open
Static PWA on Netlify · all file processing in the browser (DuckDB-WASM in a worker) · Functions
only for Claude, GitHub and the World Bank proxy · optional Supabase Auth accounts everywhere, but only `/agents`
(and `/api/agents/*`) requires login + `super_admin` (D17); Supabase holds account data only (D19) · Netlify Blobs
the only app server state · Vite + TS + React, vite-plugin-pwa, SheetJS, ECharts · Free plan.

## ADR format (`docs/adr/NNNN-title.md`)
```markdown
# NNNN: <title>
Status: proposed | accepted | superseded by NNNN
Context: <forces, constraints, links to docs/decisions.md>
Decision: <one paragraph>
Consequences: <good, bad, follow-ups>
Alternatives considered: <short>
```

## Design review checklist
- Does any user row or cell leave the browser? (Must not. Only schema + aggregates to `/api/insights`.)
- Is a new server, database or third-party script introduced? (Not allowed without an owner decision.)
- Module boundaries (ADR 0001): `contracts/` (types + zod only) · `engine/` (worker, no React, no network) ·
  `gen/` (pure, deterministic emitters) · `insights/` · `charts/` · `ui/` (presentational) · `app/` (routes, store;
  network only in `app/api/`) · `agents/` (console entry, ADR 0003) · `netlify/functions/` (may import only
  `src/contracts`). Checked in CI by `scripts/check-boundaries.mjs`; details in
  `knowledge/software-architect/docs/module-boundaries.md`.
- Contracts are typed (TypeScript types + zod at Function boundaries) and versioned
  (`mise_recipe: 1`).
- Fits mobile memory budgets (docs/02 soft limits) and Netlify limits (60 s sync, 15 min background).
- Testable: golden files for emitters, E2E path on iPhone/Pixel profiles.
