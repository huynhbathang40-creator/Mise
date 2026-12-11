# Mise: decisions log

Owner decisions that **override** anything else in `docs/`. If a research file says otherwise,
this file wins. Agents must follow these and raise a question to the Orchestrator rather than
work around them.

| # | Date | Decision |
|---|---|---|
| D0 | 2026-12-10 | **Architecture:** Mise is a PWA on Netlify. It is a static front end where **all file processing runs in the browser** (DuckDB-WASM). **Netlify Functions exist only for the Claude API and GitHub calls** (plus the whitelisted, cached World Bank sample proxy). No other servers. *(Amended 2026-12-11 by D17: Supabase Auth also offers optional end-user accounts, and a Supabase `profiles` table holds account roles. No user files or rows are ever stored there.)* |
| D1 | 2026-12-10 | **Agent Console** lives on the **same Netlify site at `/agents`**, protected by **Supabase login, `super_admin` role only** (Supabase is added in a later step). It is not a separate site and not Netlify team login. *(Amended 2026-12-11 by D17: the role now lives in `public.profiles.role`, not only in `app_metadata`.)* |
| D2 | 2026-12-10 | **Approve commits straight to `main`** with one **atomic Git Data API commit**. No branch, no deploy preview, no Promote step. **Deploy Previews are turned off.** |
| D3 | 2026-12-10 | **GitHub auth = fine-grained personal access token** limited to **this one repository**, **Contents: read and write**, **90-day expiry**. Not a GitHub App. **Server-side allow/deny path lists** are enforced before storing a proposal and again before committing. |
| D4 | 2026-12-10 | **Insights:** `claude-haiku-5-5` is the default, with placeholder templates, the digit validator and a template fallback. `claude-sonnet-5-5` is used **only as a fallback**. **No paid LLM eval for now.** The owner (a native speaker) reviews the Vietnamese sentences. Keep the **"What we send" panel** and the **AI-off toggle**. |
| D5 | 2026-12-10 | **Agent chat** on the Agents page uses **each agent's own model from its `.claude/agents/*.md` file**. ~~The owner sets a **spend limit in a separate Anthropic workspace** for the console key.~~ *(Replaced 2026-12-11 by D15: one Anthropic workspace with a $10 monthly spend limit and separate daily token budgets.)* |
| D6 | 2026-12-10 | **Starter Kit v1 = copy-paste text files only:** cleaned CSV, star schema notes, DAX, Power Query M, Tableau calculated fields, and a README with the expected KPI values. **PBIP/TMDL and `.tds` are roadmap.** |
| D7 | 2026-12-10 | **v1 scope:** no chat Q&A over data, no cloud warehouse connectors. **Files and World Bank samples only.** |
| D8 | 2026-12-10 | **Soft size limits:** 50 MB CSV / 10 MB XLSX on mobile (desktop about 500 MB / 50 MB). **Show them in the UI** before upload and in the error messages. |
| D9 | 2026-12-10 | **Stack confirmed:** Vite + TypeScript + React, vite-plugin-pwa, DuckDB-WASM single-threaded in a Web Worker, SheetJS, Apache ECharts, Netlify Blobs. |
| D10 | 2026-12-10 | **Stay on the Netlify Free plan.** Design within its limits (see below). |
| D11 | 2026-12-10 | **No pricing or payment pages** anywhere in the app. ~~End users need no account.~~ *(Replaced 2026-12-11 by D17: accounts are optional; every core feature still works without one.)* |
| D12 | 2026-12-11 | **Health Score severity** = the **share of data affected (0 to 1)**, and **every column is equally important** (importance = 1). Penalty = weight × severity; score = 100 − total penalties. **All weights, band cut-offs and token lists live in one config file**, covered by **golden tests** (first fixture: interview 02's 16-row sales CSV, 86.1 before and 98.3 after cleaning). Answers interview 02. |
| D13 | 2026-12-11 | **Ambiguous dates** (for example `05/11/2026`, where both parts could be the day or the month) are **detected during profiling**. Before Auto-Clean runs, the user **confirms the day/month order** for each affected column in an extra step. **The choice is recorded in the recipe** and replayed in both SQL and Power Query M; replay never guesses again. Answers interview 02. |
| D14 | 2026-12-11 | **SQL and M must give identical results.** (a) **Never silently turn decimals into whole numbers:** a numeric column stays DECIMAL unless **every** non-missing value is a whole number; only then is it cast to an integer type. (b) **Thousands separators are stripped according to the detected locale** (for example `1,234.5` en vs `1.234,5` vi/de), the same way in SQL and in M, and the locale is recorded in the recipe. (c) **Trim removes leading and trailing whitespace only** (never inner spaces), with the same character set in both emitters. Parity is proven with golden tests that run the same fixture through both. Answers interview 03. |
| D15 | 2026-12-11 | **Security answers (interview 04):** **no MFA in v1** (single super admin; MFA is a roadmap item). **The repo is public:** never commit secrets, and **agent prompts stay inside the Functions bundle** (never in `dist/`). **One Anthropic workspace** with a **$10 monthly spend limit**; **daily token budgets: 100k for insights and 300k for the Agent Console**, counted in **Netlify Blobs** with a hard stop (insights fall back to templates). A **same-site Netlify rewrite of `/auth/v1/*` to Supabase is acceptable if it is tested**; otherwise use a **separate CSP for `/agents`**. Replaces the two-workspace part of D5. |
| D16 | 2026-12-11 | **PWA (interview 05):** `start_url` is `"/"`. Caching the **public World Bank sample datasets** offline in the service worker is allowed as a **documented exception**; **no other `/api/*` response is ever cached**. |
| D17 | 2026-12-11 | **Optional end-user accounts with Supabase Auth.** Sign up, log in, log out and forgot password with **email and password**, plus **Continue with Google** (`signInWithOAuth`, provider `google`). **Upload, clean, dashboard, insights and Starter Kit need no account.** A **`public.profiles` table** linked to `auth.users` has a **`role` column (default `user`)** with **row level security**: people read only their own row and **can never change their role**; the role is changed only by the owner through SQL or the Supabase dashboard, so a new sign-up can never become `super_admin`. **Only `super_admin` can open `/agents`, chat with agents or Approve.** Every Netlify Function that serves the Agent Console checks the **Supabase access token and the role on every request**. The app and Functions use **only the Supabase project URL and the publishable key, never the secret (service-role) key.** A new **`supabase-auth-engineer`** agent owns this area. Replaces "End users need no account" (D11) and amends D0 and D1. |
| D18 | 2026-12-11 | **Interview follow-ups:** the suggested next steps from all five interviews are part of the plan ([build-plan.md](build-plan.md)). Documentation, decisions, agents, skills and knowledge are done first; **no app code is built yet.** |
| D19 | 2026-12-11 | **Owner confirmed two readings of D17.** (1) **Only the Agent Console Functions (`/api/agents/*`) require a Supabase login and the `super_admin` role.** `/api/insights` and `/api/worldbank` **stay anonymous**, protected by per-IP rate limits and the daily token budgets in Netlify Blobs (D15). (2) **Supabase stores account data only:** `auth.users` and the `public.profiles` role table. **Never user files, datasets, recipes or insights.** |
| D20 | 2026-12-11 | **Owner answers for the Agent Console (AC-Q1, AC-Q2).** (1) **Cached reads count at 10 % against the daily token budgets:** settled usage = `input_tokens + cache_creation_input_tokens + 0.1 × cache_read_input_tokens + output_tokens` (rounded up), for both the insights and the console counters. (2) **If a model refuses, stop and show the refusal; never retry on another model.** No `fallbacks` / server-side fallback beta; `stop_reason: "refusal"` ends the turn, runs no tools and the UI shows that the agent declined. Applies to insights too: a refused insight call falls back to the template sentences, not to Sonnet (the Sonnet fallback stays for errors and overload). Replaces the refusal-fallback wording in docs/05 and docs/08 §2 and AC1. |

## Consequences for the build

- **Routes:** public app `/`, `/clean`, `/dashboard`, `/kit`, `/learn`. Owner-only **`/agents`** (UI)
  and **`/api/agents/*`** (Functions: `list`, `chat`, `jobs`, `proposals`, `approve`).
- **Supabase auth check (in every `/api/agents/*` Function, on every request; D17):** verify the Supabase
  access token (JWT) server-side against the project's JWKS (asymmetric keys, never a shared JWT secret):
  signature, issuer, audience `authenticated` and expiry. Then require `role === "super_admin"` from the
  **`profiles` table** (D17). **Settled (VS2, docs/08 §5.3):** every `/api/agents/*` Function checks, on every
  request and in this order: `Origin` (state-changing methods), the bearer token verified with `jose` against
  the project JWKS (ES256 pinned, `iss` from the env value never the request host, `aud: authenticated`, `exp`),
  `sub === AGENTS_OWNER_USER_ID`, then `role === 'super_admin'` read from the caller's own `public.profiles`
  row with the caller's token and the publishable key under RLS (option A). No custom access token hook in v1.
  State-changing requests (chat, job create/cancel, proposal store, Approve) also call `auth.getUser(token)`,
  so a signed-out session is refused. If `AGENTS_OWNER_USER_ID` is unset, or any lookup fails, the console
  fails closed (503). The role is never cached across requests. **Never read the role from `user_metadata`.**
  Also check `Origin` and use a CSRF defence for POSTs. The Supabase URL and publishable key may be
  public. **The secret / service-role key is never set anywhere** (not in the browser, not in Functions).
  *(Changed 2026-12-11: previously the role was read from `app_metadata`.)*
- **Public Functions stay anonymous:** `/api/insights` and `/api/worldbank` do not require a login,
  because every core feature works without an account (D17). They are protected by per-IP rate limits and
  the daily token budgets in Netlify Blobs (D15). *(Confirmed by the owner, D19.)*
- **Supabase holds accounts only:** `auth.users` and `public.profiles` (id, role, timestamps). No user
  files, datasets, rows, recipes, dashboards or insights are ever stored in Supabase; recipes stay in
  IndexedDB. *(Confirmed by the owner, D19.)*
- **Spend (D15):** one Anthropic workspace, $10/month spend limit set by the owner in the Anthropic
  Console. Two Blobs counters with a hard stop, in store `budget`: keys `insights/<UTC date>` (100,000
  tokens) and `agents/<UTC date>` (300,000 tokens), reserve-then-settle with strong consistency (Blobs store
  names cannot contain `/`). **Two API keys in the one workspace:** `ANTHROPIC_INSIGHTS_KEY` (insights) and
  `ANTHROPIC_AGENT_KEY` (Agent Console), so one can be revoked alone. **`ANTHROPIC_API_KEY` and
  `ANTHROPIC_AUTH_TOKEN` are never set**, so a client built without an explicit key fails instead of
  charging the wrong path. *(Settled by security-privacy-expert, docs/08 §5.10–5.11.)*
- **Supabase SQL (step 11):** `supabase/migrations/0001_profiles.sql` (profiles + RLS, run once before any
  sign-up) and `supabase/manual/promote_super_admin.sql` (run once by the owner after the first sign-in). Both
  are run by the owner in the SQL Editor, never by an agent or the Agent Console.
- **Approve flow:** re-validate the proposal → atomic commit to `main` (Git Data API: blobs → tree →
  commit → `PATCH refs/heads/main`, `force: false`; on a fast-forward failure mark the proposal
  "stale") → Netlify builds production from the push. **Rollback** = Netlify instant rollback to
  the previous deploy, plus a revert commit made the same way.
- **Because there are no previews and no branch gate,** the safeguards are: the deny list
  (Functions, build config, dependencies, CI, `.claude/**` and secrets are never committable from
  the console), the size and file-count caps, the diff review, a **secret scan and the test suite in
  the Netlify build** (a failing build never publishes), and instant rollback.
- **Netlify Free plan:** Functions, streaming, Background Functions and Blobs are available on
  credit-based plans including Free (per the Background Functions docs). Monthly credit and
  bandwidth limits apply, so: precache the DuckDB-WASM bundle in the service worker (one download
  per device), cache World Bank responses for 24 h (and offline in the service worker, D16), keep `/api/insights` rate-limited, and track
  usage in the Netlify UI. *(verify: code-based `rateLimit` availability on Free. If it is not
  available, fall back to per-IP counters in Blobs.)* Turning off Deploy Previews also saves
  build minutes.
- **No LLM eval in CI:** the digit/placeholder validator unit tests stay in CI, because they are free.
  Vietnamese quality = owner review of a fixed sample sheet that the Insight Writer produces.
