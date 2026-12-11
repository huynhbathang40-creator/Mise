# Mise: expert roster (agent team)

**Fixed decision:** Mise is a PWA on Netlify. It is a static front end, and **all file
processing runs in the browser** (DuckDB-WASM + SheetJS in a Web Worker). **Netlify Functions
are used only for the Claude API and GitHub calls** (plus the thin World Bank proxy from
[10](10-sample-data-world-bank.md)). There are no other servers. Supabase Auth provides **optional**
end-user accounts and the `super_admin` role for `/agents` (decision D17); it stores account data only, never
files or rows. Every agent below works inside this constraint and must push back on any design that moves user
data to a server.

This roster has the 15 required roles plus **one added role, the Frontend Engineer**. Every
other role designs a part or owns an engine, but the app needs someone who builds and owns the
React shell, routing, state and i18n plumbing that joins all the parts. No other roles are added:
accessibility, localization, performance and docs are shared skills (see the matrix), not
separate agents.

On 2026-12-11 the owner added a 17th role, the **Supabase Auth Engineer** (decision D17), because optional
accounts, roles and row level security are a security-critical area that no existing role owned.

Agent files will live in `.claude/agents/<slug>.md`, which is the list the Agent Console reads
([08](08-agent-console-security.md)). The "Persona" and "Model" columns match the agent files; reasons are in [agent-brains.md](agent-brains.md). Originally the model column was a suggestion: Opus for roles that need
cross-cutting judgment and security reasoning, Sonnet for focused build work. The Meta Agent can
tune it.

## 1. Roster

| # | Agent (slug) | Persona | Model | One-line job description |
|---|---|---|---|---|
| 1 | **Orchestrator** (`orchestrator`) | **Quinn** | opus | Runs the team: turns goals into a plan and tasks, routes each task to the right expert, tracks dependencies and done-criteria, resolves conflicts and reports progress to the project lead. |
| 2 | **Meta Agent** (`meta-agent`) | **Ada** | opus | Builds and improves the agents themselves: writes and revises `.claude/agents/*.md` (frontmatter, prompts, tool grants), runs agent evals and retires or splits agents when the roster stops fitting the work. |
| 3 | **Software Architect** (`software-architect`) | **Ines** | opus | Owns the system design: module boundaries (UI, worker engine, Functions), data contracts (recipe schema, fact objects, dashboard spec), ADRs, and keeping every decision inside the browser-only, Functions-only-for-Claude/GitHub rule. |
| 4 | **Data-Profiling Engineer** (`data-profiling-engineer`) | **Linh** | sonnet | Builds the in-browser data engine: DuckDB-WASM and SheetJS loading, profiling, the 0–100 Health Score, Auto-Clean with before/after, and the versioned, replayable Cleaning Recipe. |
| 5 | **Dashboard & Data-Viz Designer** (`dataviz-designer`) | **Flo** | sonnet | Designs and implements the auto-dashboard: semantic column typing, chart-selection rules, KPI cards and layout, filters and cross-filtering in ECharts, and the accessible table view for every chart. |
| 6 | **Power BI & Tableau Expert** (`bi-expert`) | **Minh** | opus | Generates the Starter Kit: star schema, Power Query M from the recipe, DAX measures (PBIP/TMDL on the roadmap), Tableau calculated fields (and `.tds`), and checks them against the real tools. |
| 7 | **Bilingual Insight Writer** (`insight-writer`) | **Thu** | sonnet | Writes EN + VI insights from code-computed facts only: candidate queries with "Show your work" SQL, placeholder templates, the Claude phrasing prompt, the no-digit validator, and the Learn-mode and UI copy in both languages. |
| 8 | **API Integration Expert, World Bank** (`worldbank-api-integrator`) | **Bao** | haiku | Builds the curated sample datasets: the whitelisted, cached World Bank Indicators proxy, pagination and error handling, reshaping to CSV, and source attribution. |
| 9 | **Mobile / PWA Expert** (`pwa-mobile-expert`) | **Kai** | sonnet | Makes Mise installable and offline-capable on iPhone and Android: manifest, service worker (Workbox), precaching of the Wasm engine, install UX, share target, storage persistence and mobile memory limits. |
| 10 | **Security & Privacy Expert** (`security-privacy-expert`) | **Vera** | opus | Guards the privacy promise and the attack surface: aggregates-only payloads, PII masking, CSP, secrets handling, Console auth, token scope, path allow-list, rate and spend limits, and security reviews of every PR touching Functions. |
| 11 | **Agent-Console Engineer** (`agent-console-engineer`) | **Otto** | opus | Builds `/agents`: the agent list from `.claude/agents`, streaming chat and background jobs via Netlify Functions + the Claude API, proposals, diff review, and Approve → atomic GitHub commit → Netlify redeploy. |
| 12 | **Apple-style UI Designer** (`ui-designer-appleliquid-glass`) | **Sable** | sonnet | Owns the visual language: an Apple Liquid Glass–inspired design system (materials, depth, color, type, motion, icons, dark mode), producing tokens and components that stay legible, accessible and fast on phones. |
| 13 | **Apple-style UX Designer** (`ux-designer-applehig`) | **Wren** | sonnet | Owns the experience, following Apple's Human Interface Guidelines: flows from upload to Starter Kit, navigation, the Learn-mode teaching moments, empty and error states, install hints and accessibility-first interaction design. |
| 14 | **QA Engineer** (`qa-engineer`) | **Tess** | sonnet | Owns quality: test strategy, fixtures, golden files, Playwright E2E on iPhone/Pixel profiles, axe accessibility checks, performance and file-size limits, the LLM number-leak eval and release sign-off. |
| 15 | **Netlify Engineer** (`netlify-engineer`) | **Nash** | sonnet | Owns hosting and delivery: `netlify.toml`, headers and CSP, Functions config and limits, Blobs stores, environment variables and contexts, deploy previews, build pipeline, rollbacks and observability. |
| 16 | **Frontend Engineer** (`frontend-engineer`) *(added)* | **Rhea** | sonnet | Builds and owns the React + Vite + TypeScript app shell: routing, state, worker messaging, i18n plumbing, and turning Sable's and Wren's designs into components that every feature plugs into. |
| 17 | **Supabase Auth Engineer** (`supabase-auth-engineer`) *(added, D17)* | **Tam** | opus | Owns optional accounts: email+password sign up, log in, log out, forgot password and Continue with Google; PKCE sessions and redirect URLs; the `profiles` table with its role column, row level security and sign-up trigger; and the token + `super_admin` check in every `/api/agents/*` Function. Uses only the project URL and publishable key. Owns `supabase/` (`migrations/0001_profiles.sql`, `manual/promote_super_admin.sql`; the owner runs them, never an agent). |

### Who works when

| Phase | Lead | Main contributors |
|---|---|---|
| Design | Software Architect, Wren (UX), Sable (UI) | Security & Privacy, Data-Viz, Orchestrator |
| Build: data and kit | Data-Profiling Engineer, Power BI & Tableau Expert | Insight Writer, Data-Viz, Frontend |
| Build: app and platform | Frontend Engineer, PWA Expert, Netlify Engineer | World Bank Integrator, Sable, Wren |
| Build: accounts and auth | Supabase Auth Engineer | Security & Privacy, Frontend Engineer, Wren (UX), Netlify Engineer, QA Engineer |
| Build: Agent Console | Agent-Console Engineer | Security & Privacy, Supabase Auth Engineer, Netlify Engineer, Meta Agent |
| Test | QA Engineer | every builder (unit tests for their own code) |
| Deploy and run | Netlify Engineer, Orchestrator | Security & Privacy (go-live review), Agent-Console Engineer (Console operations), Meta Agent (agent upkeep) |

## 2. Skills and who shares them

**Owner** = the accountable expert, who reviews any change in this area. **Also used by** = agents
who need the skill to do their own job.

### Leadership and agent operations

| Skill | Owner | Also used by |
|---|---|---|
| Task decomposition, planning, dependency tracking, status reporting | Orchestrator | Software Architect, Meta Agent |
| Writing Claude Code agent definitions (frontmatter: name, description, model, tools; system prompts; least-privilege tool grants) | Meta Agent | Orchestrator, Agent-Console Engineer |
| Prompt engineering and LLM evals (rubrics, golden sets, regression runs) | Meta Agent | Insight Writer, Agent-Console Engineer, QA Engineer |
| Cost governance (Anthropic workspaces, spend limits, token budgets, cost per task) | Orchestrator | Agent-Console Engineer, Security & Privacy, Netlify Engineer, Insight Writer |
| Architecture decision records and design reviews | Software Architect | Orchestrator, Security & Privacy, Netlify Engineer |

### Data engine and BI

| Skill | Owner | Also used by |
|---|---|---|
| DuckDB SQL and DuckDB-WASM (bundles, workers, file registration, `SUMMARIZE`, spilling, streaming results) | Data-Profiling Engineer | Power BI & Tableau Expert, Insight Writer, Data-Viz Designer, World Bank Integrator, QA Engineer |
| File parsing (CSV dialects, encodings, SheetJS for XLSX, header detection) | Data-Profiling Engineer | PWA Expert (shared or opened files), World Bank Integrator (CSV output), QA Engineer |
| Data quality and Health Score design (missing, duplicates, types, outliers, weights) | Data-Profiling Engineer | Insight Writer, Wren (UX, for Learn mode), QA Engineer |
| Descriptive statistics (IQR/percentiles, trends, period change, concentration) | Data-Profiling Engineer | Insight Writer, Data-Viz Designer, Power BI & Tableau Expert |
| Cleaning Recipe model (ops, parameters, schema check, versioning, replay) | Data-Profiling Engineer | Power BI & Tableau Expert, Software Architect, QA Engineer |
| Power Query M | Power BI & Tableau Expert | Data-Profiling Engineer |
| Dimensional modeling and star schema | Power BI & Tableau Expert | Data-Profiling Engineer, Software Architect |
| DAX, PBIP/TMDL | Power BI & Tableau Expert | (none) |
| Tableau calculated fields, LOD, table calcs, `.tds` | Power BI & Tableau Expert | (none) |
| Code generators from templates (identifier escaping, snapshot-tested emitters) | Power BI & Tableau Expert | Data-Profiling Engineer, Insight Writer, QA Engineer |

### Visualization, design and content

| Skill | Owner | Also used by |
|---|---|---|
| Chart selection and dashboard composition (semantic types → chart rules, KPI layout) | Data-Viz Designer | Wren (UX), Sable (UI) |
| Apache ECharts (modular imports, aria/decal, dataZoom, brush, SVG renderer) | Data-Viz Designer | Frontend Engineer |
| Apple Human Interface Guidelines, interaction design, user flows | Wren (UX) | Sable (UI), PWA Expert, Data-Viz Designer |
| Liquid Glass visual design and design system (tokens, materials, type, motion, dark mode) | Sable (UI) | Wren (UX), Frontend Engineer, Data-Viz Designer |
| Accessibility, WCAG 2.2 AA (contrast, targets, focus, screen readers, reduced motion) | Wren (UX) | Sable (UI), Frontend Engineer, Data-Viz Designer, QA Engineer |
| Bilingual EN/VI writing (insights, Learn mode, UI and error copy) | Insight Writer | Wren (UX), QA Engineer |
| Localization engineering (i18n files, `lang` switching, `Intl` number/date formats, Vietnamese diacritics in fonts and layout) | Frontend Engineer | Insight Writer, Sable (UI), QA Engineer |
| Teaching / Learn-mode explanations (why each data issue matters) | Insight Writer | Wren (UX), Data-Profiling Engineer, Power BI & Tableau Expert |

### Front end, mobile and platform

| Skill | Owner | Also used by |
|---|---|---|
| TypeScript + React + Vite | Frontend Engineer | Software Architect, Data-Profiling Engineer, Data-Viz Designer, PWA Expert, Agent-Console Engineer, World Bank Integrator, Netlify Engineer, QA Engineer |
| Web Workers and browser storage (IndexedDB, OPFS, `storage.persist`) | Frontend Engineer | Data-Profiling Engineer, PWA Expert |
| PWA (manifest, service worker/Workbox, offline, install UX, share target) | PWA Expert | Frontend Engineer, Netlify Engineer, Wren (UX), QA Engineer |
| Mobile performance and memory budgets (Safari/Android limits, file-size limits) | PWA Expert | Data-Profiling Engineer, Frontend Engineer, QA Engineer |
| Netlify platform (Functions sync/streaming/background, Blobs, env vars and contexts, headers, deploys, build hooks, rollbacks) | Netlify Engineer | Agent-Console Engineer, World Bank Integrator, Security & Privacy, Software Architect |
| External REST API integration (pagination, error shapes, caching, retries) | World Bank Integrator | Agent-Console Engineer, Netlify Engineer |
| Claude API (Messages, structured outputs, prompt caching, streaming, tool use, refusals, models) | Agent-Console Engineer | Insight Writer, Meta Agent, Security & Privacy |
| GitHub REST / Git Data API (atomic commits, refs, branches) and fine-grained tokens / GitHub Apps | Agent-Console Engineer | Security & Privacy, Netlify Engineer |
| CI/CD and release management (pipelines, preview smoke tests, rollback) | Netlify Engineer | QA Engineer, Orchestrator |

### Security, privacy and quality

| Skill | Owner | Also used by |
|---|---|---|
| Privacy engineering (aggregates-only payloads, PII detection and masking, small-cell suppression, "what we send" panel) | Security & Privacy | Insight Writer, Data-Profiling Engineer, Software Architect, Supabase Auth Engineer |
| Web application security (CSP, CSRF, auth, session handling, rate limiting, secrets never in the bundle) | Security & Privacy | Netlify Engineer, Agent-Console Engineer, Software Architect, Supabase Auth Engineer |
| Agent safety (path allow/deny lists, propose-only tools, human approval, prompt-injection hygiene) | Security & Privacy | Agent-Console Engineer, Meta Agent |
| Supabase Auth (email+password and Google sign-in, PKCE sessions, redirect URLs, JWKS token check, `super_admin` gate; skill `supabase-auth`) | Supabase Auth Engineer | Security & Privacy, Agent-Console Engineer, Frontend Engineer |
| Row level security (profiles role, policies, grants, sign-up trigger, token hook, PGlite tests; skill `row-level-security`) | Supabase Auth Engineer | Security & Privacy |
| Test engineering (Vitest, golden files, fast-check, MSW, Playwright mobile, axe) | QA Engineer | every builder writes unit tests for their own module: Data-Profiling, Power BI & Tableau, Insight Writer, Frontend, Agent-Console, Netlify, World Bank, Supabase Auth |
| Cross-tool verification (open the kit in Power BI Desktop / Tableau Public, compare numbers with DuckDB) | QA Engineer | Power BI & Tableau Expert |

## 3. Rules every agent follows

1. **No user data leaves the browser.** Only the schema and aggregates go to `/api/insights`.
   Anything else needs a Security & Privacy review.
2. **Functions exist only for Claude, GitHub and the whitelisted World Bank proxy.** There are no
   new servers or databases. (Supabase Auth provides optional end-user accounts and the `super_admin` gate for `/agents`, decisions D1 and D17; it stores account data only.) Netlify Blobs is the only state store, for counters, jobs and proposals.
3. **Numbers come from code.** No agent lets an LLM write a number, a DAX formula or a SQL query
   that ships to users.
4. **Agents propose, humans approve.** In the Agent Console, no agent can commit, and the path
   allow-list applies to every agent, the Meta Agent included.
5. **Every emitter has golden tests** and every UI flow has a mobile E2E + axe check before merge.
6. Read [decisions.md](decisions.md) first, then the matching research file in `docs/` (01–10) before starting work in that area.

The agents are built as Claude Code project subagents in `.claude/agents/` and their skills in
`.claude/skills/<skill-name>/SKILL.md`; see the root `CLAUDE.md`.
