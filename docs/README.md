# Mise: research docs

> **Mise** (from *mise en place*) preps messy CSV/Excel data so it is ready to cook in
> Power BI or Tableau. It is an installable, mobile-first Progressive Web App on Netlify.
> Data is processed in the browser. Only the schema and aggregates ever reach an AI.
> Every core feature works without an account (login is optional, D17), and the app has no
> pricing or payment anywhere.

This folder holds the research for the team of expert agents that will build Mise.
Each file covers one topic. Every file ends with **Decisions** (what we recommend
building) and **Sources** (the docs we read). Facts marked *(verify)* came from
third-party sources or could not be confirmed in the official docs. Check them
before relying on them.

Research date: **2026-12-10**. Prices, limits and model names change, so re-check
the linked sources before building anything that depends on a number.

## Index

| # | File | Question it answers |
|---|---|---|
| 01 | [01-use-case-and-competitors.md](01-use-case-and-competitors.md) | Who is Mise for? What do Julius AI, Polymer, Powerdrill, Zoho Analytics, Power BI Copilot, Tableau Pulse and MISA AVA do, and which gaps does Mise fill? |
| 02 | [02-browser-data-engine.md](02-browser-data-engine.md) | How do we profile, score and clean data in the browser with DuckDB-WASM and SheetJS? What are the file size limits? How do we record cleaning steps as a replayable recipe and translate them to Power Query M? |
| 03 | [03-charts-and-dashboard.md](03-charts-and-dashboard.md) | Which charting library (ECharts vs Chart.js vs Observable Plot)? How do we auto-pick chart types from column types? |
| 04 | [04-dax-and-tableau-generation.md](04-dax-and-tableau-generation.md) | How do we generate correct DAX measures, a star schema and Tableau calculated fields from a schema, and how do we validate them? What goes in the Starter Kit zip? |
| 05 | [05-claude-insights-cost.md](05-claude-insights-cost.md) | What is the cheapest safe way to phrase insights (EN + VI) with the Claude API: model, caching, aggregates-only payloads, cost per file, and a "Show your work" SQL trail? |
| 06 | [06-pwa-installability.md](06-pwa-installability.md) | What makes a PWA installable on iPhone and Android? What goes in the manifest and the service worker, and what are the iOS caveats? |
| 07 | [07-architecture-netlify.md](07-architecture-netlify.md) | What is the architecture for a static Netlify site plus Netlify Functions? Covers limits, Blobs, environment variables, headers and the World Bank sample-data proxy. |
| 08 | [08-agent-console-security.md](08-agent-console-security.md) | How does the Agent Console list `.claude/agents`, chat through a Function, propose code changes and commit only after the user clicks Approve? Covers login, the token, the path allow-list, rate and spend limits, and long jobs. |
| 09 | [09-testing-and-accessibility.md](09-testing-and-accessibility.md) | What is the test strategy (unit, golden, E2E on mobile, LLM evals) and the accessibility target (WCAG 2.2 AA)? |
| — | [decisions.md](decisions.md) | **Owner decisions (override everything else):** /agents + Supabase, commit to main, PAT, Haiku, Starter Kit v1 scope, stack, Free plan |
| — | [build-plan.md](build-plan.md) | What is being done now (docs, agents, knowledge) and what is built later, who owns each task and in which order? |
| — | [build-contract.md](build-contract.md) | Phase B: which agent owns which folder, the pinned packages, npm scripts, routes and Functions, so builders work in parallel without editing the same files |
| — | [expert-roster.md](expert-roster.md) | Which expert agents design, build, test, deploy and run Mise (and its Agent Console), and which skills they share? |
| — | [agent-brains.md](agent-brains.md) | Which model, first name and personality does each agent have, why that model, and where is its knowledge folder? |
| 10 | [10-sample-data-world-bank.md](10-sample-data-world-bank.md) | How do we pull free sample datasets from the World Bank Indicators API (no key)? |

## Product pillars (from the brief)

1. **Data Health Score (0-100)** with every issue explained (missing values, duplicates,
   wrong types, outliers). A **Learn mode** teaches why each issue matters.
2. **One-click Auto-Clean** with a before/after preview.
3. **Auto-generated interactive dashboard**: KPI cards, trend, breakdown, top N and filters.
4. **Insights in English and Vietnamese**. Every number is computed by code first. Each
   insight has a **"Show your work"** button that reveals the SQL. Claude only phrases
   sentences from aggregates and never invents numbers.
5. **Reusable Cleaning Recipe**: every step is saved, so next month's file gets the same
   cleaning and dashboard. The recipe exports as **Power Query M**.
6. **Power BI / Tableau Starter Kit (.zip)**: cleaned CSV, suggested star schema, DAX
   measures and Tableau calculated fields.
7. **Privacy Mode**: files never leave the browser. Only the schema and aggregated
   statistics are sent to an AI.
8. **Agent Console** (admin only): chat with the agents in `.claude/agents`. Agents
   propose code changes, the user clicks Approve, the change is committed to GitHub and
   Netlify redeploys.

## Cross-cutting decisions (summary)

| Area | Decision | Detail in |
|---|---|---|
| Data engine | DuckDB-WASM (single-threaded bundle) in a Web Worker. SheetJS converts Excel to CSV/Arrow first. | 02 |
| Charts | Apache ECharts with modular imports, the SVG renderer on mobile and the `aria` module, plus an accessible data-table fallback | 03 |
| Insight AI | Claude Haiku 5.5 with structured output and placeholder templates. Code fills in every number, and a validator rejects any digit in the model's text. Claude Sonnet 5.5 is the quality fallback. | 05 |
| Agent AI | Claude Opus 5.5 (the current default model), streaming, called only from Netlify Functions | 08 |
| Frontend | Vite + TypeScript + React. `vite-plugin-pwa` (Workbox) for the service worker. | 06, 07 |
| Hosting | Netlify static deploy + Functions (sync 60 s, streaming 60 s / 20 MB, background 15 min) + Netlify Blobs for jobs, proposals and rate-limit counters | 07 |
| Commits | GitHub Git Data API (atomic multi-file commit) with a fine-grained PAT limited to this one repo (Contents: read/write). A server-side path allow-list. A push triggers the Netlify deploy. | 08 |
| Tests | Vitest (unit + golden files for SQL, M, DAX and Tableau output), Playwright on iPhone and Pixel profiles, axe-core, validator tests (paid LLM eval deferred, D4) | 09 |
