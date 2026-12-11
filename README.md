# Mise

Mise (from *mise en place*) preps messy CSV/Excel data so it is ready to cook in Power BI or Tableau:
a private, bilingual (EN/VI), installable PWA on Netlify.

Research and design notes for the build team live in [`docs/`](docs/README.md). The owner's decisions are in
[`docs/decisions.md`](docs/decisions.md) and override everything else.

## What Mise is

- **Files never leave your browser.** CSV and Excel files are read, profiled and cleaned in the browser (DuckDB-WASM in a
  worker). Only the column schema and aggregate numbers go to `/api/insights`, and the "What we send" panel shows exactly
  what, with an AI-off toggle.
- A Health Score with a Learn mode, one-click Auto-Clean, an auto dashboard, EN/VI insights with "Show your work" SQL,
  a reusable Cleaning Recipe (exports to Power Query M) and a Starter Kit download. Every number comes from code, never from a model.
- Optional accounts (Supabase Auth: email and password, or Google). Every core feature works without an account.
  Only the owner (`super_admin`) can open the Agent Console at `/agents`.
- No pricing or payment anywhere.
- Hosting: Netlify **Free plan**, production builds from `main`, Deploy Previews off. Netlify Functions exist only for the
  Claude API (`/api/insights`, `/api/agents/*`), GitHub (Approve) and a whitelisted World Bank proxy (`/api/worldbank`).
  Netlify Blobs is the only app server state; Supabase holds account data only.

## Local development

Requires Node 22 or newer.

```sh
npm ci                  # install (the lockfile is committed; three SDKs are pinned to exact versions)
npm run dev             # Vite dev server on http://localhost:5173 (the app; Functions are not served here)
npm run build           # agents index -> vite build -> dist/_headers
npm run typecheck && npm run lint && npm run check:boundaries
```

`npm run dev` shows the whole client app (file processing, Health Score, dashboard, kit). The Netlify Functions are not part
of Vite, so insights fall back to template sentences and the World Bank samples need a deployed site or the Netlify CLI
(`npx netlify-cli dev --offline --dir dist`; it needs network access to `dl.deno.land` for its edge-function layer, which
some sandboxes block). To try the account pages locally you need a **separate** Supabase development project: put its URL and
publishable key in a git-ignored `.env.local` as `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`, and add
`http://localhost:5173/account/callback`, `/account/confirm` and `/account/reset` to that project's redirect list.
Never put a secret in a `VITE_*` variable: Vite copies those into the public bundle.

## Tests

| Command | What it runs |
|---|---|
| `npm test` | Vitest, everything: unit, golden files, Function tests (mocked Anthropic, GitHub and World Bank, real local Blobs), build and header checks |
| `npm run test:golden` | Only the golden files in `tests/golden/` (Health Score, SQL, Power Query M, DAX, kit). Review every golden diff |
| `npm run e2e` | Playwright on iPhone 14, Pixel 7 and desktop, with axe accessibility checks (`tests/e2e/`). It builds the site and serves it with `vite preview`. Needs a Chromium (`PW_CHROMIUM=/path/to/chromium` or `npx playwright install chromium`) |
| `npm run check:secrets` | Scans `dist/` for key prefixes, the agent prompt text and the knowledge markers; also checks the source rules |
| `npm run build:ci` | What Netlify runs: typecheck, lint, boundary check, all tests, build, secret scan |
| `bash scripts/check-headers.sh <url> B <supabase-origin>` | After a deploy: one CSP per route, `connect-src`, cache headers, `/rest/*` and `/auth/v1/*` 404s |

## Deploy on Netlify (Free plan)

The owner does these steps once. Nothing in this repo deploys by itself except Netlify's own build of `main`.

1. **Connect the repo.** Netlify, Add new site, Import an existing project, GitHub, pick this repository, branch `main`.
2. **Build settings come from `netlify.toml`**: leave the UI fields empty or as detected. The build command runs the
   build in an empty environment (`env -i`, so the Anthropic keys and the GitHub token are invisible to `npm test`), then
   typecheck, lint, tests, secret scan, and finally writes `dist/_headers`. A failing build never publishes; the last good
   deploy stays live.
3. **Turn Deploy Previews and Branch deploys off** (Project configuration, Build and deploy, Branches and deploy
   contexts: production branch `main`, Deploy Previews "None", Branch deploys "None"). The toml cannot switch them off.
   Also leave "Pull request previews" off.
4. **Set the environment variables** (table below) in Project configuration, Environment variables. Use the Production
   context. Mark every secret **"Contains secret values"**. The Free plan has no variable scopes, so every variable is
   visible to the build; the empty-environment build is what keeps the secrets away from `npm test`.
5. **Supabase** (a Supabase Free project, separate from any development project):
   1. SQL Editor, run `supabase/migrations/0001_profiles.sql` once. It creates `public.profiles` with row level security.
   2. Authentication, Providers: email is on by default (keep "Confirm email" on). Enable **Google** (see
      [`docs/11-supabase-auth.md`](docs/11-supabase-auth.md) section 3.2 for the Google Cloud steps; the Google redirect URI is
      `https://<ref>.supabase.co/auth/v1/callback`; the Google client secret goes only into Supabase, never into Netlify).
   3. Authentication, URL Configuration: Site URL `https://<your-site>`; Redirect URLs, exact entries only:
      `https://<your-site>/account/callback`, `https://<your-site>/account/confirm`, `https://<your-site>/account/reset`.
      No wildcards and no localhost.
   4. Copy Project URL and the publishable key (Project Settings, API) into `VITE_SUPABASE_URL` and
      `VITE_SUPABASE_PUBLISHABLE_KEY`. **Never use the secret / service-role key anywhere.**
   5. Deploy once, open the site, **sign up** at `/account` with your own email and confirm it.
   6. SQL Editor, open `supabase/manual/promote_super_admin.sql`, put your email in it and run it. It prints your user id.
      Copy that id into `AGENTS_OWNER_USER_ID` in Netlify and redeploy (Deploys, Trigger deploy). Until it is set, every
      `/api/agents/*` call answers 503 for everyone.
6. **Anthropic**: one workspace in the Claude Console with a **$10 monthly spend limit** (Settings, Limits), holding two API keys
   (`ANTHROPIC_INSIGHTS_KEY` for `/api/insights`, `ANTHROPIC_AGENT_KEY` for the console). Daily token budgets in Blobs
   (100k insights, 300k console) stop calls before the limit does. The limit cannot tell the two keys apart.
7. **GitHub token** for the console's Approve: a fine-grained personal access token, this repository only, Permissions:
   Contents read and write, expiry 90 days. Put the expiry date in `GITHUB_TOKEN_EXPIRES_AT` so the console can warn you,
   and rotate it two weeks before. Do not add a ruleset that requires pull requests on `main` (Approve commits straight to `main`).
8. **Before the first deploy**, check that `RATE_LIMIT_SALT` is set (required, 16+ random characters; without it the rate limiter denies and `/api/worldbank` answers 503).
9. **After the first deploy**, you must run `bash scripts/check-headers.sh https://<your-site> B https://<ref>.supabase.co` and
   fix anything it reports.

### The Supabase origin is generated, not committed

The account and agents pages need your Supabase origin in their Content-Security-Policy `connect-src`. A `netlify.toml`
cannot read environment variables, so `scripts/gen-headers.mjs` writes `dist/_headers` at the end of `npm run build`
from `VITE_SUPABASE_URL`. You commit nothing. All other pages keep `connect-src 'self'`. The build fails if
`VITE_SUPABASE_URL` is missing or not of the form `https://<20 characters>.supabase.co`, and the last build step checks the
written file against the variable. There are no `[[headers]]` tables in `netlify.toml` (header changes go in the script,
with tests in `tests/build/`).

### Environment variables

"Build" means the value reaches `vite build` (only `VITE_*` values are passed, by design). "Functions" means read at run
time by Netlify Functions. Secrets are set in the Netlify UI only, never in `netlify.toml` or the repo (it is public).

| Variable | Scope | Kind | Where to get it |
|---|---|---|---|
| `ANTHROPIC_INSIGHTS_KEY` | Functions (`insights`) | **secret** | Claude Console, API keys, key 1 in the $10-limit workspace |
| `ANTHROPIC_AGENT_KEY` | Functions (`agents-chat`, `job-background`) | **secret** | Claude Console, API keys, key 2 in the same workspace |
| `GITHUB_TOKEN` | Functions (Approve, console) | **secret** | GitHub, Settings, Developer settings, fine-grained token: this repo only, Contents read and write, 90 days |
| `RATE_LIMIT_SALT` | Functions (rate limits) | **secret** | You make it up: 16 or more random characters, for example `openssl rand -base64 32`. It keys the HMAC that turns an IP address into a Blobs key. **If it is unset or shorter than 16 characters, the Blobs rate limiter denies (`/api/worldbank` and the console routes answer 503) instead of falling back to an unsalted hash** |
| `AGENTS_OWNER_USER_ID` | Functions (`/api/agents/*`) | plain | The uuid printed by `supabase/manual/promote_super_admin.sql`. Unset means every console call answers 503 |
| `GITHUB_REPO` | Functions (Approve) | plain | `owner/name` of this repository, for example `your-user/Mise` |
| `GITHUB_TOKEN_EXPIRES_AT` | Functions (console banner) | plain | The token's expiry as an ISO date (`2027-03-01`). Optional; the console shows days left |
| `VITE_SUPABASE_URL` | Build (inlined in the bundle) and Functions (JWT issuer check) | public | Supabase, Project Settings, API: `https://<20 characters>.supabase.co`, no path, no trailing slash |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Build (inlined) and Functions | public | Supabase, Project Settings, API: the publishable key (`sb_publishable_...`). Never the secret key |
| `INSIGHTS_DAILY_TOKEN_BUDGET` | Functions | plain, optional | Default 100000. Daily token budget for insights (hard stop, then template sentences) |
| `AGENTS_DAILY_TOKEN_BUDGET` | Functions | plain, optional | Default 300000. Daily token budget for the console (hard stop, then 429) |
| `URL` | Functions | set by Netlify | The site's primary URL. Netlify provides it; the Origin check and the background job starter use it. Do not set it |

**Never set:** `ANTHROPIC_API_KEY` or `ANTHROPIC_AUTH_TOKEN` (the SDK would pick them up silently and skip the budget
counters; every client is built with an explicit key), `SUPABASE_SERVICE_ROLE_KEY`, any `sb_secret_...` key, or
`SUPABASE_JWT_SECRET` (tokens are checked against the public JWKS). The build and the secret scan fail on these names.
Never give a secret a `VITE_` name. Model ids are fixed in the code (`netlify/functions/_lib/anthropic.ts`), not variables.

### Rate limits

- Two Netlify rate-limit rules (the Free plan allows 2), both written in code, not in the Netlify UI and not in the toml:
  `/api/insights` and `/api/agents/chat`, 20 requests per 60 seconds per IP and domain (`config.rateLimit` in the Function
  files). Netlify may lag by about 10 seconds before it enforces them. Check them under Project configuration, Security,
  Rate limiting after the first deploy. Nothing needs to be configured in the UI.
- `/api/worldbank` has a per-IP counter in Netlify Blobs (60 per minute), and the console routes have per-user counters,
  all keyed with `RATE_LIMIT_SALT`.
- Daily Blobs token budgets and the $10 Anthropic spend limit are the backstops for cost.

### Rollback

If a bad build is already live: Netlify, Deploys, open the last good production deploy, **Publish deploy** (instant
rollback; it takes seconds and rebuilds nothing). New pushes to `main` will not publish until you click **Start auto
publishing**, so fix or revert first (a revert commit to `main`), then turn auto publishing back on. A build that fails
never publishes, so rollback is only for problems that tests do not catch. Practise it once on a quiet day (publish the
previous deploy, check the site, publish the latest again).

## Security notes

- One Content-Security-Policy per response, `connect-src 'self'` on every data page; the Supabase origin only on
  `/account*` and `/agents*`, and the console also requires Trusted Types (`require-trusted-types-for 'script'`).
- Dependencies for the Claude, Supabase and JWT code (`@anthropic-ai/sdk`, `@supabase/supabase-js`, `jose`) are pinned to
  exact versions: update them on purpose, then rerun the tests.
- The security review's findings and the release checklist are in [`docs/08-agent-console-security.md`](docs/08-agent-console-security.md).
