---
name: cicd-release
description: "CI/CD and releases for Mise: build checks, push-to-main production deploys without previews, smoke tests and rollback."
when_to_use: "Use when changing the build pipeline, release checklist, or handling a bad deploy."
user-invocable: false
---

# CI/CD and release (D2: no deploy previews; everything goes to `main`)

Pipeline (GitHub Actions on push + the Netlify build itself):
1. Lint, typecheck, Vitest (unit + golden files), locale key check.
2. `vite build` → **secret scan of `dist/`** (`sk-ant-`, `github_pat_`, `ghp_`, `sb_secret_`, `service_role`,
   `GOCSPX-`, a file named `agents.json`, any `prompt_sha`, the `## Before you answer` sentinel) → fail on hit
   (D15, ADR 0004). The Netlify build runs in an **empty environment** (Free plan has no env scopes).
3. Playwright (iPhone + Pixel + desktop) with axe against `vite preview`.
4. Netlify production build runs steps 1-2 too; **a failing build never publishes**, so the last
   good deploy stays live.
5. After deploy: smoke E2E against production (load, sample dataset, score, dashboard, kit download).
6. On failure: Netlify **instant rollback**, then a fix or revert commit to `main`.

Release checklist (QA + Security sign-off): golden diffs reviewed, manual Power BI Desktop and
Tableau Public open of a kit, VI sample sheet reviewed by the owner when copy changed, CSP and
headers verified, no new external origins.
Agent Console commits follow the same pipeline; the console shows the build result.
