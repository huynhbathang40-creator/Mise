# Mise: build plan

Owner: `orchestrator` (Quinn). Last updated **2026-12-11**. [decisions.md](decisions.md) overrides this file.

The plan has two phases. **Phase A (now)** is documentation, decisions, agents, skills and knowledge only.
**Phase B (later)** builds the app. Nothing in Phase B starts until the owner says so (D18).

Every task has one owner agent. Tasks in the same wave have no dependency on each other and are launched
at the same time. The wave order was checked with `knowledge/orchestrator/examples/02-plan-waves.mjs`
(no cycles).

## Phase A: documents, decisions, agents (now)

| Wave | Id | Owner | Task | Output | Source |
|---|---|---|---|---|---|
| 1 | MA1 | meta-agent | Add the 17th agent `supabase-auth-engineer`: agent file, its own skills, `knowledge/supabase-auth-engineer/` (notes from the official Supabase Auth, supabase-js, Google sign-in and RLS pages, each with source link and date, plus examples that run and pass), brain row, roster, CLAUDE.md team table and fixed-decision summary, `knowledge/README.md` index | `.claude/agents/supabase-auth-engineer.md`, `.claude/skills/*`, `knowledge/supabase-auth-engineer/**`, `docs/agent-brains.md`, `docs/expert-roster.md`, `CLAUDE.md` | D17 |
| 1 | AR1 | software-architect | ADRs 0001-0005 (boundaries and contracts, worker API, `/agents` entry and CSP, agent prompts inside Functions, Approve guardrails), 0006 Health Score config (D12), 0007 recipe contract for confirmed date order, locale and casts (D13, D14) | `docs/adr/0001…0007` | Interviews 01, 02, 03; D12-D15 |
| 1 | VS1 | security-privacy-expert | Re-check key naming under one workspace; update the security docs for D15/D17 (public sign-up, nobody can self-promote to `super_admin`, login on public pages, Google OAuth redirects and CSP `connect-src`/`form-action`, `/auth/v1/*` rewrite test plan with the separate `/agents` CSP as fallback, repo public, no MFA in v1); review the `/agents` CSP split and deny list | `docs/08-agent-console-security.md`, `docs/07-architecture-netlify.md` (security sections) | Interviews 01, 04; D15, D17 |
| 1 | NE1 | netlify-engineer | Secret and route names table; header and CSP blocks drafted **as text in docs/07** (no `netlify.toml` yet); empty-environment build design; one-CSP check; `/auth/v1/*` rewrite prototype **plan** | `docs/07-architecture-netlify.md` | Interviews 01, 04, 05 |
| 1 | DP1 | data-profiling-engineer | Health Score spec (severity = share affected, equal column importance, one weights config, golden fixtures); ambiguous-date detection; cast rule (DECIMAL unless every value is whole); locale detection for thousands separators; trim character set | `docs/02-browser-data-engine.md` | Interview 02; D12-D14 |
| 1 | UX1 | ux-designer-applehig | Flow for confirming day/month order before cleaning; account flows (sign up, log in, log out, forgot password, Continue with Google), always optional and never in the way of a core feature | `docs/ux/` flow specs | Interview 02; D13, D17 |
| 1 | PW1 | pwa-mobile-expert | `start_url: "/"`; World Bank runtime-cache exception (scope, expiry, size cap); OAuth callback route never served stale by the service worker; no other `/api/*` caching | `docs/06-pwa-installability.md` | Interview 05; D16, D17 |
| 2 | SA1 | supabase-auth-engineer | `profiles` schema, RLS policies, sign-up trigger that always sets `role = 'user'`, Google provider setup and redirect URL lists, client session handling with only the URL and publishable key, role-check options for Functions | `docs/11-supabase-auth.md` (new research doc) | D17 |
| 2 | MA2 | meta-agent | Team-wide updates: team rule 3 in every agent file, cost-governance (one workspace, budgets), deny list additions (G4), key names from VS1, `pwa-installability` start_url, `module-boundaries.md`, harness setup fixes (node_modules symlink, `picomatch`, DuckDB Python package), D7→D3 example typo, M date/number notes for bi-expert | `.claude/**`, `knowledge/**` | Interviews 01, 03, 04 |
| 2 | BI1 | bi-expert | Power Query M side of D13/D14: multi-format `parse_date` with the confirmed order, the cast rule, locale-aware separator stripping, the same trim set; list where M and DuckDB still differ | `docs/04-dax-and-tableau-generation.md` | Interviews 02, 03 |
| 2 | IW1 | insight-writer | EN/VI copy: date-order step, account screens, "What we send" size and SHA-256 fingerprint, `/learn` privacy self-check steps | `docs/` copy sheet | Interview 04; UX1 |
| 3 | VS2 | security-privacy-expert | With SA1's options, settle how Functions check the role without the secret key; record the result in decisions.md (via orchestrator) | `docs/08`, decision note | D17 |
| 4 | AR2 | software-architect | ADR 0008: optional accounts and the auth architecture | `docs/adr/0008-…` | D17, VS2 |
| 4 | AC1 | agent-console-engineer | Design of the R2 login check (updated for profiles role), R5 diff screening, Functions that refuse datasets | `docs/08` console section | Interview 04; VS2 |
| 4 | QA1 | qa-engineer | Test plans: canary test (AI on/off), build secret-visibility check, Health Score goldens, SQL/M parity goldens, auth negative tests (incl. self-promotion attempt), rewrite test, manual Power BI / Tableau check | `docs/09-testing-and-accessibility.md` | Interviews 03, 04, 05 |
| 5 | GATE | security-privacy-expert + software-architect | Review all Phase A changes; then the orchestrator commits and pushes to `main` | review notes in Handoff | Gates |

## Step 11: accounts groundwork (done 2026-12-11)

Cost control (owner, 2026-12-11): only what accounts need now; everything else moves to step 12.

- [x] supabase-auth-engineer agent: agent file, skills `supabase-auth` and `row-level-security`, knowledge folder
  (4 notes, 3 passing examples), brain row, roster row (MA1).
- [x] `supabase/migrations/0001_profiles.sql`: profiles table, RLS, guard trigger, sign-up trigger (docs/11 §1.2).
- [x] `supabase/manual/promote_super_admin.sql`: one-time owner promotion by email (docs/11 §1.3).
  Both checked in PGlite with the knowledge stub: sign-ups get `user` (even with `role` in metadata), placeholder
  email refused, promotion works, a second `super_admin` refused, self-promotion refused (`42501`).
- [x] Decisions D19 and D20 recorded; docs/05, docs/08 and docs/11 updated.

## Step 12: remaining Phase A work (not started)

Run at most 3 experts in parallel; keep reports short.

| Id | Owner | Task | Output |
|---|---|---|---|
| AR2 | software-architect | ADR 0008 (optional accounts and the auth architecture); update ADRs 0003 and 0007 | `docs/adr/` |
| BI2 | bi-expert | Align docs/04 M parity with docs/02 DP2's final SQL (macros, casts, separators, trim) | `docs/04` |
| QA1 | qa-engineer | All test plans: canary, build secret visibility, Health Score and SQL/M goldens, auth negatives (incl. self-promotion), rewrite test, CN1–CN71, manual Power BI / Tableau check | `docs/09` |
| MA3 | meta-agent | Follow-ups: agent-console example 01 to the stale rule; netlify toml checker rules; supabase-auth skill route names (`/account/callback`, `/account/confirm`, `/account/reset`); D20 in the claude-api skill and cost notes; re-fetch the NOT FETCHED official docs when the hosts are allowed | `.claude/**`, `knowledge/**` |
| GATE | security-privacy-expert + software-architect | Review all Phase A changes, then the orchestrator pushes to `main` | Handoff notes |

## Phase B: build (not started; needs the owner's go)

Taken from the interviews' suggested next steps that write code or config:

- frontend-engineer: folder structure once ADR 0001 is accepted; PWA config and install screens; login screens.
- data-profiling-engineer: engine code from the interview 02 demo, with the 16-row CSV as a golden fixture.
- bi-expert: M emitter for `parse_date`, casts, separators and trim, with golden parity tests.
- netlify-engineer: `netlify.toml` (empty-env build, headers, one CSP per route, `/auth/v1/*` rewrite prototype and its test).
- supabase-auth-engineer: Supabase and Google configuration (the `profiles` SQL is already in `supabase/`, step 11).
- agent-console-engineer: login check, diff screening, no-dataset Functions.
- qa-engineer: implement the Phase A test plans; owner runs the manual Power BI Desktop / Tableau Public check (cannot run in this environment).
- pwa-mobile-expert: Workbox config with the World Bank exception; real-phone checks.

## Open items

Tracked by the orchestrator; resolved items move into decisions.md.

- ~~Key variable naming~~ settled (VS1). ~~How Functions read the role~~ settled (VS2).
  ~~Public Functions anonymous?~~ yes (D19). ~~Cache reads, refusals~~ D20.
- Login now appears on public pages, so the public CSP must reach Supabase too. Without the tested
  `/auth/v1/*` rewrite, the public CSP would need the Supabase origin in `connect-src` (VS1).
