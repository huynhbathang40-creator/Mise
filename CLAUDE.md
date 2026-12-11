# Mise: guide for Claude Code

Mise ("mise en place") is an installable PWA on Netlify. It preps messy CSV/Excel files for
Power BI and Tableau: a Health Score with Learn mode, one-click Auto-Clean, an auto dashboard,
EN/VI insights with "Show your work" SQL, a reusable Cleaning Recipe (exports to Power Query M)
and a Starter Kit download. Files are processed **in the browser only**.

**Read first:** `docs/decisions.md` (the owner's decisions; they override everything), then
`docs/README.md` (research index) and `docs/expert-roster.md` (the team).

## The team

The project is run by 17 expert subagents in `.claude/agents/`. Each one has a model, a first
name, a personality and a set of skills (see `docs/agent-brains.md`). Skills live in `.claude/skills/<skill-name>/SKILL.md` and are
preloaded into each agent through its `skills:` field.

| Agent | Model | Role |
|---|---|---|
| `orchestrator` (Quinn) | opus | Runs the team: plans, runs experts in parallel, routes handoffs, commits to `main`, reports |
| `meta-agent` (Ada) | opus | Builds and improves the agents and skills |
| `software-architect` (Ines) | opus | Module boundaries, contracts, ADRs, design reviews |
| `data-profiling-engineer` (Linh) | sonnet | DuckDB-WASM engine, parsing, Health Score, Auto-Clean, recipes |
| `dataviz-designer` (Flo) | sonnet | Chart auto-pick, dashboard, ECharts |
| `bi-expert` (Minh) | opus | Star schema, Power Query M, DAX, Tableau calcs, Starter Kit |
| `insight-writer` (Thu) | sonnet | EN/VI insights (code numbers, Haiku phrasing), Learn mode, UI copy |
| `worldbank-api-integrator` (Bao) | haiku | World Bank samples via a cached proxy Function |
| `pwa-mobile-expert` (Kai) | sonnet | Installable, offline PWA on iPhone and Android |
| `security-privacy-expert` (Vera) | opus | Privacy promise, CSP, secrets, auth, agent safety; release gate |
| `agent-console-engineer` (Otto) | opus | `/agents`: chat, jobs, proposals, Approve → commit to `main` |
| `ui-designer-appleliquid-glass` (Sable) | sonnet | Liquid Glass-style visual design system |
| `ux-designer-applehig` (Wren) | sonnet | Apple HIG flows, interaction, accessibility-first UX |
| `qa-engineer` (Tess) | sonnet | Tests, E2E on phones, axe, cross-tool checks; release sign-off |
| `netlify-engineer` (Nash) | sonnet | Netlify Free plan hosting, Functions, Blobs, env vars, deploys |
| `frontend-engineer` (Rhea) | sonnet | React app shell, routing, state, i18n, components |
| `supabase-auth-engineer` (Tam) | opus | Optional accounts (email+password, Google), `profiles` role + RLS, token and `super_admin` check in Functions |

## Knowledge

Every agent has `knowledge/<agent-name>/` with `docs/` (notes from the official documentation, each with its
source link and retrieval date) and `examples/` (small worked examples that were run and pass). Every agent file
has a **Before you answer** section: read the whole knowledge folder first and prefer it over memory. Run all
examples with `node knowledge/_harness/run-all.cjs` (after `npm ci` in `knowledge/_harness`). See
`knowledge/README.md`. Only `meta-agent` edits `knowledge/`; it is on the Agent Console's deny list.

## How the team works

- **The orchestrator runs the experts in parallel.** For any multi-step goal, use the
  `orchestrator` agent, or run the session as it: `claude --agent orchestrator`. It splits the
  work by owner and launches every task whose inputs are ready at the same time. It runs tasks
  one after another only when one really depends on another.
- **Agents hand work to each other through the orchestrator.** Experts do not call each other
  and do not have the `Agent` tool. Each expert ends its work with a **Handoff block** (skill
  `team-handoff`): status, files changed, decisions, the next agent and task, open questions and
  verification. The orchestrator reads the block, routes the next tasks and tracks them.
- **Review gates:**
  - Security & Privacy reviews any change to data flow, Functions, auth, secrets, dependencies
    or the Agent Console.
  - QA signs off before a release.
  - The Architect reviews structural changes.
- **Git:** everything is committed and pushed to **`main`**. This is the owner's standing rule.
  The orchestrator commits verified work. Commit messages describe the change and never name a
  model.

## Fixed decisions (summary; full list in `docs/decisions.md`)

- Static PWA on Netlify, **Free plan**. All file processing happens in the browser: DuckDB-WASM,
  single-threaded, in a worker.
- **Netlify Functions only for the Claude API, GitHub and the whitelisted World Bank proxy.**
  There are no other servers. Netlify Blobs is the only app server state, and Supabase holds account data only (`auth.users`, `profiles`; D19).
- Only the schema and aggregates are sent to the AI. The app keeps the "What we send" panel and
  the AI-off toggle.
- Insights: `claude-haiku-5-5` by default, `claude-sonnet-5-5` only as a fallback, and template
  sentences when neither works. Numbers come from code. There is no paid LLM eval; the owner
  reviews the Vietnamese.
- **Agent Console** is at `/agents` on the same site. Only a `super_admin` can open it, chat or
  Approve. The role lives in the Supabase `public.profiles.role` column (D17), and every
  `/api/agents/*` Function checks the access token and the role on every request. Chat uses
  each agent's own model.
- **One Anthropic workspace** with a $10 monthly spend limit, plus daily token budgets in
  Netlify Blobs: 100k for insights and 300k for the Agent Console, with a hard stop (D15).
  The repo is public: never commit secrets.
- **Approve** makes one atomic Git Data API commit straight to `main`: no branch, no deploy
  preview, no Promote step. Deploy Previews are off. GitHub access uses a fine-grained PAT (this
  repo only, Contents: read and write, 90-day expiry), with server-side allow/deny path lists.
- Starter Kit v1 ships copy-paste text files only. PBIP/TMDL and `.tds` are on the roadmap.
- v1 has no chat Q&A and no warehouse connectors: files and World Bank samples only.
- Soft size limits are shown in the UI: 50 MB CSV / 10 MB XLSX on mobile.
- Stack: Vite + TypeScript + React, vite-plugin-pwa, SheetJS, Apache ECharts, Netlify Blobs.
- **Optional end-user accounts** with Supabase Auth (D17): email and password (sign up, log in,
  log out, forgot password) and Continue with Google. Every core feature works without an
  account. A `profiles` table with RLS holds the role (default `user`); nobody can change their
  own role. Only the Supabase project URL and publishable key are used, never the secret
  (service-role) key. **No pricing or payment pages anywhere.**

## Editing the team

Only `meta-agent` changes `.claude/agents/`, `.claude/skills/` and `knowledge/`, and it does so here in
Claude Code. These paths are on the Agent Console's deny list, so agents can never change
their own prompts or permissions from `/agents`. Keep `docs/expert-roster.md` in sync with the
agents.
