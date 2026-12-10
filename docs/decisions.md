# Mise: decisions log

Owner decisions that **override** anything else in `docs/`. If a research file says otherwise,
this file wins. Agents must follow these and raise a question to the Orchestrator rather than
work around them.

| # | Date | Decision |
|---|---|---|
| D0 | 2026-12-10 | **Architecture:** Mise is a PWA on Netlify. It is a static front end where **all file processing runs in the browser** (DuckDB-WASM). **Netlify Functions exist only for the Claude API and GitHub calls** (plus the whitelisted, cached World Bank sample proxy). No other servers. |
| D1 | 2026-12-10 | **Agent Console** lives on the **same Netlify site at `/agents`**, protected by **Supabase login, `super_admin` role only** (Supabase is added in a later step). It is not a separate site and not Netlify team login. |
| D2 | 2026-12-10 | **Approve commits straight to `main`** with one **atomic Git Data API commit**. No branch, no deploy preview, no Promote step. **Deploy Previews are turned off.** |
| D3 | 2026-12-10 | **GitHub auth = fine-grained personal access token** limited to **this one repository**, **Contents: read and write**, **90-day expiry**. Not a GitHub App. **Server-side allow/deny path lists** are enforced before storing a proposal and again before committing. |
| D4 | 2026-12-10 | **Insights:** `claude-haiku-5-5` is the default, with placeholder templates, the digit validator and a template fallback. `claude-sonnet-5-5` is used **only as a fallback**. **No paid LLM eval for now.** The owner (a native speaker) reviews the Vietnamese sentences. Keep the **"What we send" panel** and the **AI-off toggle**. |
| D5 | 2026-12-10 | **Agent chat** on the Agents page uses **each agent's own model from its `.claude/agents/*.md` file**. The owner sets a **spend limit in a separate Anthropic workspace** for the console key. |
| D6 | 2026-12-10 | **Starter Kit v1 = copy-paste text files only:** cleaned CSV, star schema notes, DAX, Power Query M, Tableau calculated fields, and a README with the expected KPI values. **PBIP/TMDL and `.tds` are roadmap.** |
| D7 | 2026-12-10 | **v1 scope:** no chat Q&A over data, no cloud warehouse connectors. **Files and World Bank samples only.** |
| D8 | 2026-12-10 | **Soft size limits:** 50 MB CSV / 10 MB XLSX on mobile (desktop about 500 MB / 50 MB). **Show them in the UI** before upload and in the error messages. |
| D9 | 2026-12-10 | **Stack confirmed:** Vite + TypeScript + React, vite-plugin-pwa, DuckDB-WASM single-threaded in a Web Worker, SheetJS, Apache ECharts, Netlify Blobs. |
| D10 | 2026-12-10 | **Stay on the Netlify Free plan.** Design within its limits (see below). |
| D11 | 2026-12-10 | **No pricing or payment pages** anywhere in the app. End users need no account. |

## Consequences for the build

- **Routes:** public app `/`, `/clean`, `/dashboard`, `/kit`, `/learn`. Owner-only **`/agents`** (UI)
  and **`/api/agents/*`** (Functions: `list`, `chat`, `jobs`, `proposals`, `approve`).
- **Supabase auth check (in every `/api/agents/*` Function):** verify the Supabase access token
  (JWT) server-side, either by validating the signature against the project's JWKS or by calling
  Supabase `auth.getUser(token)`. Read the role from **`app_metadata`** (set only by the server or
  admins), **never from `user_metadata`** (users can edit that). Require `role === "super_admin"`.
  Also check `Origin`, expiry and a CSRF defence for POSTs. The Supabase URL and anon key may be public.
  The service-role key must never reach the browser, and the console does not need it.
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
  per device), cache World Bank responses for 24 h, keep `/api/insights` rate-limited, and track
  usage in the Netlify UI. *(verify: code-based `rateLimit` availability on Free. If it is not
  available, fall back to per-IP counters in Blobs.)* Turning off Deploy Previews also saves
  build minutes.
- **No LLM eval in CI:** the digit/placeholder validator unit tests stay in CI, because they are free.
  Vietnamese quality = owner review of a fixed sample sheet that the Insight Writer produces.
