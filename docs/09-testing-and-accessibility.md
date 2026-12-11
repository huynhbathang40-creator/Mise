# 09: Testing and accessibility

Owner: `qa-engineer` (Tess). Plan written for QA1 (build-plan step 12). **No test code exists yet** (D18: Phase B
starts on the owner's go). This file names every test file and folder the build will create, so the Phase B team
can implement them without guessing. [decisions.md](decisions.md) overrides this file.

Rules that shape everything below: no user data leaves the browser (D0, D19); numbers come from code; **no paid LLM
eval (D4)**, so the Anthropic, GitHub and World Bank calls are mocked; skipped tests are reported, never hidden.

## 1. Layers and where the tests live

| Layer | Tool | Folder / files |
|---|---|---|
| Unit | Vitest | `tests/unit/**` (engine, gen, insights, contracts, charts, app wrappers) |
| Golden files | Vitest snapshots (files, reviewed in the diff) | `tests/golden/<fixture>/**`, test runner `tests/golden/golden.test.ts` |
| Parity (SQL vs M) | Vitest + DuckDB (Node) + owner's manual M run | `tests/golden/parity/**`, `tests/golden/parity/parity.test.ts` |
| Property | fast-check inside Vitest | `tests/unit/**/*.prop.test.ts` |
| Engine integration | Vitest + DuckDB (`@duckdb/node-api` in Node for speed, **pinned to the same DuckDB core version as the shipped `@duckdb/duckdb-wasm`**, so goldens do not drift; the WASM smoke suite in Chromium re-runs every parity case and the `sales_messy` goldens) | `tests/unit/engine/*.int.test.ts`, `tests/e2e/wasm-smoke.spec.ts` |
| Functions | Vitest + MSW (Anthropic, GitHub, World Bank) + local JWKS + mock PostgREST | `tests/functions/**/*.test.ts` and shared mocks in `tests/functions/_kit/` |
| SQL (accounts) | Vitest + PGlite on the profiles migration | `tests/sql/*.test.ts` (against `supabase/migrations/0001_profiles.sql`) |
| E2E + axe | Playwright | `tests/e2e/**/*.spec.ts`, config `playwright.config.ts`, fixtures `tests/e2e/_fixtures.ts` |
| Build and header checks | Node scripts run by `build:ci`, plus their own tests | `scripts/scan-secrets.mjs`, `scripts/assert-clean-env.mjs`, `scripts/check-headers.sh`, tests in `tests/build/*.test.ts` |
| Manual | Checklists, results in `docs/verification/<date>.md` | Section 12 |

Shared fixtures live in `tests/fixtures/` (section 2). Commands (names fixed in [build-contract.md](build-contract.md)): `npm run test` (Vitest, all of the above except E2E),
`npm run test:golden` (golden and parity only), `npm run e2e` (Playwright, `--trace off` unless debugging a failure),
`npm run check:boundaries`, `npm run check:secrets`, `npm run build:ci` (lint, typecheck, tests, boundary check, build,
`dist/` scan; docs/07). Function tests live in `tests/functions/`, never under `netlify/functions/`, so no test file
can be deployed as a Function.

Every emitter change ships with golden updates reviewed in the diff. Every UI flow ships with a mobile E2E and an
axe check. Update goldens only with `vitest -u` plus a human reading of the diff (a golden nobody read once hides
bugs: the knowledge example found an unescaped `[Total Revenue [VND]]` that way).

## 2. Fixtures (`tests/fixtures/`)

| File | Covers |
|---|---|
| `sales_messy.csv` | Interview 02's 16-row, 7-column file, copied exactly (3 missing cells, 2 duplicate rows, 3 date formats, 1 outlier, 2 inconsistent text columns). First golden fixture. |
| `sales_vn.csv` | Vietnamese headers and values, `dd/mm/yyyy`, decimal comma, `N/A`, trailing spaces, duplicates, "Hà Nội" / "ha noi" / "HÀ NỘI", outliers |
| `sales_semicolon_bom.csv` | `;` delimiter, UTF-8 BOM, decimal comma |
| `sales_title_rows.xlsx` | Title rows above the header, two sheets, merged-cell artifacts, Excel serial dates |
| `survey.csv` | Google Forms export, mostly categorical, no measure |
| `worldbank_gdp.csv` | Clean baseline from a World Bank sample (expected score at least 90) |
| `next_month_*.csv` | Same schema as `sales_messy.csv` with a renamed and an extra column (replay) |
| `canary.csv` | Cells, headers, file name and sheet name carrying unique markers (section 3) |
| `edge/` | empty file, header-only, 1 column, 200 columns, UTF-16, 50 MB and 10 MB generated at test time (not committed) |
| `parity/*.csv` | Inputs for the parity goldens (section 6) |

## 3. Canary test: only schema and aggregates leave the browser (R8, D0, D19)

Files: `tests/e2e/canary.spec.ts` (browser), `tests/functions/insights/payload.test.ts` (Function),
`tests/unit/insights/payload.test.ts` (builder in `src/insights/payload/`, ADR 0001), `tests/unit/app/api/auth-wrapper.test.ts`.

**Markers.** `tests/fixtures/canary.csv` uses unique strings that cannot occur by chance: `CANARY_CELL_<rand>` in
text cells (several columns), `CANARY_PII_<rand>` in the cells of columns named `email` / `họ tên` (PII relabelled
`Item n`), `CANARY_RARE_<rand>` as a category with fewer than 5 rows (must be dropped), `CANARY_HDR_<rand>` as a
non-PII column header (schema, so it may appear **only** in the schema field of the payload), the file name
`CANARY_FILE_<rand>.csv` and a sheet name `CANARY_SHEET_<rand>` in an XLSX variant. `<rand>` is generated per run.

**Browser spy (Playwright, iPhone 14 + Pixel 7).** `page.on('request')` plus `route` on `**/*` records, for every
request: URL (path and query), method, headers, `postData()`, and every WebSocket frame and `sendBeacon`. A
Service Worker is allowed to run (`serviceWorkers: 'allow'`), so its fetches are seen too.

| # | Case | Expected |
|---|---|---|
| C1 | **AI off.** Load canary, score, clean, dashboard, kit | **Zero** requests to `/api/*`, zero to any other origin (assert the full request list equals app assets only) |
| C2 | **AI on, insights mocked.** Same flow | One `POST /api/insights`. Body parses with the same strict zod schema the Function uses; size at most 16 KB; no `CANARY_CELL`, `CANARY_PII`, `CANARY_RARE`, `CANARY_FILE`, `CANARY_SHEET` anywhere in URL, headers or body; `CANARY_HDR` appears only under the schema field |
| C3 | "What we send" panel | The text shown equals the posted bytes; the SHA-256 shown equals `sha256(postData)` computed by the test; with AI off the panel says nothing is sent |
| C4 | Aggregates only | Payload has no row arrays, no `example_values`, no groups under 5 rows (assert `CANARY_RARE` absent and every group count at least 5) |
| C5 | **Auth traffic (T10, docs/08 §5.4, docs/07).** With the canary loaded, sign up, log in, refresh, log out, forgot password against the dev project or a mocked `/auth/v1/*` | No marker in any `/auth/v1/*` URL, header or body; `signUp` and `updateUser` bodies contain no `data` / `options.data`; every request to `/auth/v1/*` stays on our origin (zero `*.supabase.co`) |
| C6 | Other Functions | `/api/worldbank` request carries only the whitelisted indicator/country query; no body |
| C7 | Strict schema (Function) | Extra field, nested `rows`, 16 KB + 1 byte, a digit-bearing model reply: 400 / 413 / template fallback. The Function logs only counts, timings and token use (assert logs for markers) |
| C8 | Network code stays in `src/app/api/` | `scripts/check-boundaries.mjs` test: a `fetch` in `src/engine/` or `src/gen/` fails the check |
| C9 | Mutation check | Plant a marker into the payload builder once; C2 must fail, then remove it |

Also run C1 and C2 with the service worker updated and offline (C1 only): offline processing of a local file makes
no network request at all.

## 4. Build secret-visibility check (no secret in `dist/`, empty environment)

Files: `scripts/scan-secrets.mjs`, `scripts/assert-clean-env.mjs`, tests in `tests/build/scan-secrets.test.ts`,
`tests/build/assert-clean-env.test.ts`, `tests/build/dist-shape.test.ts`.

| # | Check | Expected |
|---|---|---|
| B1 | Scan walks every file under `dist/` (including `.map`, the service worker and the workers) for `sk-ant-`, `github_pat_`, `ghp_`, `sb_secret_`, `service_role`, `GOCSPX-`, any `prompt_sha`, the sentinel `## Before you answer`, any `.claude/agents` text | Exit 0 on a clean build |
| B2 | **Plant each pattern once** in a temp `dist/` copy (and inside a `.map` file) | The scan exits non-zero and names the file; one test per pattern (mutation check) |
| B3 | A file named `agents.json` anywhere under `dist/` | Fails (ADR 0004) |
| B4 | Source rule: `new Anthropic()` without `apiKey`, `SUPABASE_JWT_SECRET`, `service_role`, `sb_secret_` in `netlify/functions/**` | Fails (CN14) |
| B5 | `assert-clean-env.mjs` with `ANTHROPIC_TEST_FAKE=x`, `GITHUB_TOKEN`, `SUPABASE_SERVICE_ROLE_KEY`, `ANTHROPIC_API_KEY` set | Fails; passes with only the allowed names and the two `VITE_SUPABASE_*` values |
| B6 | **Empty-env build:** run `env -i PATH HOME CI=true NODE_ENV=production VITE_SUPABASE_URL=https://example.supabase.co VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_test sh -c 'node scripts/assert-clean-env.mjs && npm run build:ci'` in CI | Succeeds with no other variable; `dist/` contains the two public values and nothing else secret-shaped |
| B7 | Only `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` exist as `VITE_*` names; no `VITE_*` matching `KEY|SECRET|TOKEN` except the publishable key | Fails otherwise |
| B8 | `agents.html` and the gate chunk contain no console strings and no `modulepreload` of the console chunk (CN69) | Pass |
| B9 | Every `*.wasm` in `dist/` is in the service worker precache list (Workbox skips big files with only a warning) | Pass |
| B10 | **One CSP per route:** `scripts/check-headers.sh <preview-url>` on `/`, `/agents`, `/agents/x`, `/account/callback`, `/assets/<worker>.js`, an unknown path | Exactly one `Content-Security-Policy` header each; `connect-src 'self'` (under ADR 0003 path B, `/account/*` and `/agents/*` add only the Supabase origin; every other route stays exactly `'self'`); no `unsafe-inline`/`unsafe-eval` in `script-src` |
| B11 | `npm audit --omit=dev` and a lockfile check (`npm ci` succeeds, no lockfile drift) | No high or critical advisories |

B1, B2 and B5 run in the unit step (fast); B6, B10 in CI after the build; the Netlify production build runs B1-B7
inside the empty environment.

## 5. Health Score goldens (D12, ADR 0006)

Files: `tests/golden/sales_messy/{profile.json,score.json,score.after.json}`,
`tests/golden/health-score.test.ts`, `tests/unit/engine/health-score.test.ts`,
`tests/unit/contracts/health-config.test.ts`, `tests/unit/engine/health-score.prop.test.ts`.

| # | Case | Expected |
|---|---|---|
| H1 | `sales_messy.csv` before cleaning | Score **86.1**, band `needs_a_little_prep`, `penalty_total` 13.875; breakdown missing 3 ÷ 112 (0.80), duplicates 2 ÷ 16 (2.50), types 1 ÷ 7 (3.57), outliers 1 ÷ 30 (0.33), categories 2 ÷ 3 (6.67), structure 0 |
| H2 | Same file after Auto-Clean with day-first order recorded | **98.3**, `ready_to_cook`; 14 rows; missing 3 ÷ 98 (0.92), outliers 2 ÷ 26 (0.77), everything else 0 |
| H3 | Rounding | Computed in double precision, rounded once, half-up, 1 decimal; a fixture with a `.x5` edge asserts half-up; band uses the rounded value (89.95 → 90.0 → "Ready to cook") |
| H4 | Config | `src/engine/config/health-score.json` passes `healthScoreConfigSchema`; weights sum to exactly 100; bands descend to 0; tokens unique; **no other file holds a scoring constant** (a grep test over `src/**`) |
| H5 | Config change | Changing a weight without updating the goldens fails H1; `version` is in `score.json` |
| H6 | Provisional | Unconfirmed day/month order: score marked provisional, column left out of outliers (D13) |
| H7 | Learn mode | Explanations read only the breakdown (`affected`, `denominator`, `severity`, `weight`, `penalty`); a spy proves nothing recomputes |
| H8 | Other fixtures | `sales_vn.csv`, `survey.csv`, `worldbank_gdp.csv` (at least 90) each get `score.json` goldens, hand-checked once |
| H9 | Property (fast-check) | Score in 0-100; never rises when an affected count rises; 16-row and 1-million-row files with the same shares score the same; `is_outlier_*` columns are never scored |
| H10 | Engine integration | `DECIMAL` values reach the UI as numbers, not unscaled integers (`25.50`, not `2550`); percentiles use `quantile_cont(c::DOUBLE, ...)` (fixture `1.00..1.03` gives q25 `1.0075`) |

## 6. SQL/M parity goldens (D13, D14, ADR 0007)

Files: `tests/golden/parity/<case>/{input.csv,recipe.json,recipe.sql,recipe.pq,expected.csv}`,
`tests/golden/parity/parity.test.ts`, `tests/golden/parity/expected-from-pq.md` (owner's manual record),
`tests/unit/gen/{sql,m}/*.test.ts`.

Each case runs one input through the SQL emitter in DuckDB (CI: output equals `expected.csv`, SQL text equals
`recipe.sql`), compares the M text to `recipe.pq` (CI), and runs the JavaScript mirror of the M helpers on the input
(CI: output equals `expected.csv`; docs/04 §5.6 check 3). The owner runs the M text in Power Query once per release
(section 12) and compares to `expected.csv` cell for cell.

| Case folder | What it pins |
|---|---|
| `date_dmy`, `date_mdy` | `05/11/2026` under both confirmed orders; the recipe holds the order and replay never guesses |
| `date_contradiction` | Replay file holds `25/13/2026`-style value that disagrees with the recorded order: step stops, no guess; zod rejects a list with both `%d/%m/%Y` and `%m/%d/%Y` |
| `date_month_names` | Lowercase and mixed-case month names parse the same in SQL and M |
| `num_en`, `num_eu` | `1,234.5` as `en`; `1.234,5` as `eu`; M passes no culture |
| `num_bad_groups` | `1,2,3` becomes NULL and is counted, never repaired |
| `int_vs_decimal` | Column all whole stays `BIGINT` / `Int64`; next file holding `2.5` stays decimal and is reported (D14a) |
| `leading_zeros` | `007` keeps the column as text (`keep_as_text`) |
| `trim_set` | Padding with tab, NBSP, U+2028, U+3000; inner spaces untouched; the 25 `White_Space` code points exported as `TRIM_CHARS` render identically in `mise_trim` and `MiseTrim` |
| `dedupe_stable` | Exact dedupe keeps the first row by `_mise_row` |
| `outlier_caps` | IQR fences from `quantile_cont(::DOUBLE)` equal M's `PercentileMode.ExcelInc` on the same column |
| docs/04 §5.6 "new" cases | `date_year_guard`, `date_padding`, `num_space_groups`, `int_empty_column`, `nullify_padded`, `upper_sharp_s`, `dedupe_key_first`, `fill_cap_double`, `fence_boundary`, `big_numbers`, `typed_xlsx`: adopted here; docs/04 §5.6 says what each pins and which checks cover it |

Plus: escaping unit tests per target (SQL `"` doubled; M `#"..."` with `"` doubled; DAX `'` doubled in `'T'`, `]` to
`]]` in `[C]`; Tableau `]]`) with spaces, quotes, brackets, `#`, newlines, emoji and Vietnamese diacritics, and
fast-check properties: escaping round-trips and never throws on any column name; `clean(clean(x)) == clean(x)`;
dedupe never increases rows; the digit validator rejects every string with a digit outside placeholders.
Emitters are pure: a test calls each twice and asserts byte-identical output, and `Date.now` / `Math.random` are
stubbed to throw.

Other emitter goldens per fixture in `tests/golden/<fixture>/`: `profile.json`, `score.json`, `recipe.sql`,
`recipe.pq`, `measures.dax`, `calculated_fields.md`, `star_schema.md`, kit `README.txt` (expected KPI values from
DuckDB; docs/04 §4). TMDL and `.tds` are roadmap (D6), so no goldens yet. Lints per target: balanced delimiters, function
allow-list, every reference resolves.

## 7. Auth negative tests (D17, D19; docs/11 §7 N1-N36, docs/08 §5.2-5.3)

The case list is **docs/11 §7 (N1-N36)**; do not copy it. Mapping to files (each SQL check also gets a mutation
check: plant the mistake, confirm a test fails):

| Cases | Layer | Test file |
|---|---|---|
| **N1-N9, N33 (self-promotion and RLS)**: `signUp` with `role` / `Role` / `user_role` / `is_admin` in metadata, Google sign-up with `role`, `updateUser({data:{role}})`, `PATCH`/`POST`/`DELETE` on `profiles`, other user's row = 0 rows, `anon` select refused, a later migration granting UPDATE caught by the guard trigger, trigger functions not callable, every `public` table has RLS | PGlite on `0001_profiles.sql` + the Supabase stub | `tests/sql/profiles-self-promotion.test.ts`, `tests/sql/profiles-rls.test.ts`, `tests/sql/rls-coverage.test.ts` |
| **N10-N21, N35 (token and role checks in Functions)**: no/empty/cookie token, expired, wrong `iss`, wrong `aud`/`role`/anonymous, `alg: none`, HS256, same-`kid` forgery, tampered payload, metadata role ignored, second account promoted, owner demoted (403 at once), wrong `Origin`, REST outage 503, unset or non-UUID `AGENTS_OWNER_USER_ID` = 503, one accepted case (200) | Vitest with a local JWKS and mock PostgREST | `tests/functions/_lib/auth.test.ts` |
| N16 (replay after sign-out) | Fn + Dev | `tests/functions/_lib/auth-getuser.test.ts`; Dev run recorded in `docs/verification/` |
| N30, N31 (PKCE option, no `options.data`) | unit + lint | `tests/unit/app/api/auth-wrapper.test.ts`, ESLint rule test |
| N32 (secret patterns in `dist/`) | CI scan | `tests/build/scan-secrets.test.ts` (section 4) |
| N36 (`/api/insights`, `/api/worldbank` anonymous, header ignored, never logged) | Fn | `tests/functions/insights/anonymous.test.ts`, `tests/functions/worldbank/anonymous.test.ts` |
| N22-N29, N34 (pre-takeover, enumeration, redirect allow list, link reuse, delete account, typed-code brute force) | **Dev** Supabase project, owner creates it | `tests/dev/auth-dev.spec.ts` (Playwright, skipped unless `MISE_DEV_SUPABASE=1`; CI prints "SKIPPED: needs dev project") and the record in `docs/verification/<date>.md` |

Self-promotion is a release gate: N1-N9 and N17 must pass, and the mutation checks must fail when the guard trigger
or the sign-up trigger is weakened.

## 8. The `/auth/v1/*` rewrite test (T1-T12; docs/07, docs/08 §5.4)

QA owns the tests; netlify-engineer prototypes the rewrite on a throwaway site and a test Supabase project. The row
list is **docs/07 T1-T12**; this section only names files and what runs where.

| Rows | How | File |
|---|---|---|
| T1, T2, T3, T10 | Playwright against the throwaway site: sign up, log in, `getUser`, refresh, log out, password reset (PKCE), decode `iss` / `aud`, canary sweep | `tests/e2e/rewrite/auth-flows.spec.ts` |
| T4 (Google), T11 (real phones) | Headed, owner completes Google consent once; real iPhone and Android, Safari/Chrome and installed PWAs. `bad_oauth_state` anywhere = path B | `tests/e2e/rewrite/google.headed.spec.ts` (skipped in CI) + manual record |
| T5, T9, T12(a)(c) | `curl`-style requests through `scripts/check-headers.sh` and `tests/e2e/rewrite/proxy-shape.spec.ts`: 302 `Location` passes through; every `/auth/v1/*` reply is JSON or 3xx, never `text/html`; `/rest/v1/*` other than the exact path is a 404 | same |
| T6 | Token A / B / A / B on `/auth/v1/user`: B never gets A's body; no cache hit, `Age` absent or 0; headers recorded | `tests/e2e/rewrite/no-cache.spec.ts` |
| T7 | Rate limit per user, not per Netlify egress IP; forged `X-Forwarded-For` cannot reset it (needs two networks) | manual, recorded |
| T8 | Service worker never touches `/auth/v1/*`, `/rest/*`, `/account/*`; offline reload with stale `?code=` | `tests/e2e/rewrite/sw-bypass.spec.ts` |
| T12(b)(d)(e) | Only if the owner keeps account deletion | `tests/e2e/rewrite/delete-account.spec.ts` + dashboard check |

Decision rule is docs/08 §5.4: T1-T10 pass = path A; T2, T5, T6, T7 or T4 with `bad_oauth_state` failing = path B
(separate CSP entry for login). Results go to `docs/verification/<date>-rewrite.md` and to decisions.md via the
Orchestrator. The rewrite tests re-run after any Netlify or Supabase change.

## 9. Console negatives CN1-CN71 (docs/08 AC1.10)

The case table is **docs/08 AC1.10**; it is not copied here. Each file below uses the shared test kit in
`tests/functions/_kit/` (local JWKS, mock PostgREST with call counters, MSW for Anthropic and GitHub, in-memory
Blobs with ETag, fake clock).

| CN ids | Topic | Test file |
|---|---|---|
| CN1-CN13 | Origin, content type, token source, JWKS outage, owner pin, role row, no role cache, `getUser` scope, fresh login, error hygiene | `tests/functions/_lib/auth.cn.test.ts` |
| CN14, CN69 | No secret key in source, console bundle boundaries | `tests/build/scan-secrets.test.ts`, `tests/build/agents-bundle.test.ts` |
| CN15-CN21 | Anthropic key choice, strict schemas, size caps, data refusal, no client history, agent name, output allow lists | `tests/functions/agents-chat/input.cn.test.ts` |
| CN22-CN29 | Session guards, request shape, stop reasons, four tools only, tool input, chat limits, disconnect | `tests/functions/agents-chat/chat.cn.test.ts` |
| CN30-CN41 | Read allow list, search safety, deny list, normalisation, caps, modes, idempotent store, title rules, screening strict/review zones, key-like strings | `tests/functions/_lib/paths.cn.test.ts`, `.../screen.cn.test.ts`, `tests/functions/agents-proposals/store.cn.test.ts` |
| CN42-CN53 | Approve: method, status, base agreement, stale, double click, fast-forward only, unknown PATCH result, re-validation, commit shape, GitHub errors, record | `tests/functions/agents-approve/approve.cn.test.ts` |
| CN54-CN56 | One job, job caps, checkpoint and retry | `tests/functions/job-background/job.cn.test.ts` |
| CN57-CN62 | Daily budget, races, settle (cached reads at 10 %, D20), day roll, monthly cap, usage log | `tests/functions/_lib/budget.cn.test.ts` |
| CN63-CN68, CN70 | Gate, skeleton, states, mid-session, no client storage, text rendering, no data input | `tests/e2e/agents-console.spec.ts` (mock `/api/agents/*`) |
| CN71 | axe on every gate state and console screen, EN/VI, iPhone 14 / Pixel 7 | `tests/e2e/a11y/agents.a11y.spec.ts` |

Additions the plan makes on top of AC1.10: every table row has a mutation check (plant the bug once, see red); CN13's
log assertions run on every test via a shared `afterEach` that fails if any log line holds a token or a marker; D20
refusal is covered in CN25 (`refusal` ends the turn, no tool runs, no retry on another model) and in the insights
tests (a refused insight call returns the template sentences, never a Sonnet call).

## 10. Playwright E2E on phone profiles, with axe

`playwright.config.ts` projects (device names verified in Playwright 1.63): `iphone` = `devices['iPhone 14']`
(WebKit), `pixel` = `devices['Pixel 7']` (Chromium), `desktop` = Desktop Chrome, plus `vi-dark` = Pixel 7 with
`locale: 'vi-VN'`, `timezoneId: 'Asia/Ho_Chi_Minh'`, `colorScheme: 'dark'`, `reducedMotion: 'reduce'`. Set `TZ` for the
runner. Never assert the exact zone string (Chromium reports the alias `Asia/Saigon`) and match `₫` with `\s?`.
Run against `vite preview` in CI, against production for the post-deploy smoke.

**axe fixture** (`tests/e2e/_fixtures.ts`): `makeAxeBuilder` with tags `wcag2a, wcag2aa, wcag21a, wcag21aa, wcag22aa`;
fail on serious and critical; attach full results; known issues are listed as fingerprints
(`{rule, targets}`), never as whole-array snapshots. Each flow scans in every meaningful state (open sheet, dialog,
error, "View as table"). A second helper asserts primary touch targets are at least 44x44 CSS px (axe only enforces
24; the native file input measured about 21 px high on a phone profile).

| File | Flow | Notes |
|---|---|---|
| `tests/e2e/upload-score-clean.spec.ts` | Upload CSV and XLSX, sheet picker, score, **day/month order step**, Auto-Clean, before/after diff in text | Also drag-drop alternative via file input; progress `aria-live` |
| `tests/e2e/dashboard.spec.ts` | Dashboard filters, "View as table", insights with `/api/insights` mocked, Show your work | AI on and off |
| `tests/e2e/kit.spec.ts` | Download the kit, unzip, assert file list and README expected values equal DuckDB numbers | Zip contents compared to goldens |
| `tests/e2e/recipe.spec.ts` | Export `.mise.json`, import, replay on `next_month_*.csv`, rename mapping, `NEEDS_DATE_ORDER` | |
| `tests/e2e/sample-worldbank.spec.ts` | World Bank sample via mocked `/api/worldbank`, then offline from the cache | Only `/api/worldbank` URLs in `caches` |
| `tests/e2e/pwa-offline.spec.ts` | Manifest fields and icons (192, 512, maskable), `start_url: "/"`, service worker registers, offline reload, offline processing of a local file, iOS install hint, update toast | No `/auth` entries in caches; wasm precached |
| `tests/e2e/accounts.spec.ts` | Sign up, log in, log out, forgot password, Continue with Google (button only, redirect mocked); **every core flow still works signed out** | |
| `tests/e2e/a11y/<route>.a11y.spec.ts` | One per route: `/`, `/clean`, `/dashboard`, `/kit`, `/learn`, `/how-it-works`, `/resources`, `/account/*`, `/agents` (gate states) | Light and dark, EN and VI, 320 px, 200 % zoom |
| `tests/e2e/i18n.spec.ts` | `lang` switches, VI strings at 320 px do not clip, `Intl` formats for `vi-VN` | |
| `tests/e2e/perf.spec.ts` | Budgets: first load at most 3 s on mid-range phone profile over 4G with CPU throttle (cached DuckDB excluded); 10 MB CSV profile at most 5 s; INP at most 200 ms | Numbers recorded in `docs/verification/`; failing budget is a report, not a silent skip |
| `tests/e2e/limits.spec.ts` | Soft limits (50 MB CSV / 10 MB XLSX on mobile) shown before upload and in the error; "profile first N rows" | Large files generated at test time |

Every flow also runs offline where it should (core flows) and asserts no non-asset request when AI is off.
Manual before release: VoiceOver on iPhone, TalkBack on Android, keyboard-only on desktop, 200 % zoom, real-device
install and offline (iPhone Safari, Pixel Chrome).

## 11. Approve flow E2E with a mocked GitHub API, and the messy-sample end-to-end

**Approve (console).** `tests/e2e/approve-flow.spec.ts` runs the console UI against a local mock server that serves
both `/api/agents/*` (the real Function code under test, via Netlify dev or the handlers mounted in the test
server) and a mocked GitHub REST API (MSW or a small Node server, base URL injected by env in the test build only).
Never the real GitHub, never a real PAT.

1. Owner (local JWKS, `AGENTS_OWNER_USER_ID`, `super_admin` row) opens `/agents`, chats (Anthropic mocked), a
   `propose_change` creates a proposal that passes the allow list.
2. The diff shows; Approve runs: `GET ref` (head matches `expectedBaseSha`) -> blobs -> tree -> commit ->
   `PATCH refs/heads/main` with `force: false`. The mock asserts the exact call order, one commit with
   `parents: [head]`, `base_tree` = head tree, modes `100644`, deletes `sha: null`, message
   `agent(<name>): <title>` with no model id, and **no other write** (no branch, no PR, no deploy hook).
3. Variants in the same file: stale base (head moved: `stale`, only `GET ref`), PATCH 422 (`stale`, no retry), PATCH
   timeout then reconcile (`committed` / `pending` / `stale`, never a second PATCH), double click (one write), denied
   path in a mixed proposal (whole proposal rejected, zero GitHub writes), an unacknowledged review-zone flag (409),
   GitHub 401/403/429 (`pending`, 503 messages), signed-out token replay (401).
4. Then `tests/e2e/approve-flow.a11y.spec.ts`: axe on the proposal, diff, stale and error screens (CN71).
The Function-level versions of these are CN42-CN53 (section 9); the E2E proves the UI wiring and the call sequence
together. After a real Approve (post-launch), the Netlify build result shown in the console is checked by hand.

**Messy sample end to end.** `tests/e2e/messy-sample.spec.ts` uses `sales_messy.csv` on iPhone 14 and Pixel 7:
1. Upload; assert Health Score **86.1**, "Needs a little prep" (EN), the VI band text in the VI project.
2. The date-order step appears for `Order Date`; choose day-first; the score shows as provisional until confirmed.
3. Auto-Clean: 14 rows, score **98.3**, "Ready to cook"; before/after diff lists the changes in text.
4. Dashboard renders KPI and charts; "View as table" shows the same numbers as the SQL in Show your work.
5. Download the kit; unzip; compare `powerbi/recipe.pq`, `powerbi/measures.dax`, `tableau/calculated_fields.md`,
   `schema/star_schema.md`, `mise.recipe.json` and the `README.txt` KPIs to `tests/golden/sales_messy/` (the kit layout
   of docs/04 §4 has no `recipe.sql`; that golden is checked through Show your work); the cleaned CSV row count is 14.
6. Export the recipe, reload, import and replay on `sales_messy.csv`: same result; on `next_month_*.csv`: schema
   check reports the renamed and extra column.
7. axe at every step; canary spy (section 3) runs alongside with AI off and on.

## 12. Manual cross-tool check (the owner runs it; Windows needed for Power BI Desktop)

Per release, for three fixtures: simple sales (`sales_us.xlsx` or a small clean CSV), messy VI export
(`sales_vn.csv`), and a World Bank sample. Tess prepares the pack (kit zip, expected numbers, blank result sheet);
the owner runs it; results go to `docs/verification/<date>.md` (pass/fail per row, screenshots optional). Skipped
rows are written as SKIPPED with a reason, never omitted.

| # | Check | Pass |
|---|---|---|
| X1 | Generate the Starter Kit in Mise; note the expected KPI values in its README (from DuckDB) | Values recorded |
| X2 | Power BI Desktop: load the CSVs, paste `recipe.pq` in Advanced Editor (set `FilePath`), create relationships per `star_schema.md`, mark Dim_Date, paste each DAX measure | No errors; totals, YoY and % of total equal the README to the displayed precision |
| X3 | Compare cell for cell with the parity goldens (`tests/golden/parity/*/expected.csv`): cleaned row counts, trim, dates under both orders, `en`/`eu` numbers, leading zeros, IQR caps | Equal (percentile semantics: `ExcelInc` vs `quantile_cont`) |
| X4 | Tableau Public: connect to the CSVs, create each calculated field from `calculated_fields.md` (set compute-using), compare totals and ratios | Equal |
| X5 | Open the kit on a clean machine following only the README | Works without help |
| X6 | Real phones: install PWA (iPhone Safari, Pixel Chrome), offline reload, process a local file offline, login with email and Google | Works; recorded |
| X7 | VoiceOver and TalkBack pass; owner reviews the VI sample sheet when copy changed (D4) | Verdict recorded |
| X8 | Dev Supabase project: docs/11 N22-N29, N34 and the rewrite rows T4, T7, T11 | Recorded |

A mismatch is a bug for the BI Expert with the fixture and both numbers.

## 13. Accessibility (target: WCAG 2.2 AA)

| Area | Requirement |
|---|---|
| Upload | Drag-and-drop is never the only path. A labelled `<input type="file">` is keyboard and screen-reader operable, 44 px target. Progress via `aria-live="polite"`. |
| Health Score | The score is text ("86 out of 100, Needs a little prep"), not only a gauge. The gauge has `role="img"` and a label. Issue cards are headings and lists. |
| Color | Never color-only meaning: icons or text for severity, ECharts decal patterns. Contrast 4.5:1 text, 3:1 UI and chart marks, in light and dark themes and on glass over worst-case backgrounds. |
| Charts | ECharts `aria` description plus a "View as table" toggle with a real `<table>` (caption, `scope`) and the SQL. Tooltips are never the only way to read a value. |
| Before/after | Changes are marked in text ("changed: 'ha noi' to 'HÀ NỘI'"), not only highlighted. |
| Touch targets | At least 24x24 CSS px (2.5.8); we use 44x44 for primary targets. |
| Keyboard | Everything reachable; visible focus, not obscured by sticky bars (2.4.11); skip link; no traps; Escape closes dialogs and focus is restored. |
| Motion and transparency | Honour `prefers-reduced-motion` (no chart animation) and `prefers-reduced-transparency`. |
| Language | `<html lang>` switches `en`/`vi`; mixed snippets carry `lang`. |
| Reflow | 320 px and 200 % zoom without horizontal scroll (data tables scroll inside a labelled region). |
| Errors | Linked with `aria-describedby`, plain EN and VI, with a fix (3.3.1, 3.3.3). |
| Auth | No cognitive tests; password managers work (3.3.8); the date-order step explains itself in text. |
| Learn mode | Short sentences; each explanation is a self-contained `<details>`. |

Tooling: `@axe-core/playwright` on every route and flow (section 10), `eslint-plugin-jsx-a11y`, manual screen reader
pass each release.

## 14. CI order and release sign-off

1. `npm ci` -> typecheck -> lint (jsx-a11y, boundary check, no `VITE_*` secrets) -> `vitest` (unit, golden, parity,
   property, Functions, SQL) -> locale key check (EN and VI) -> `vite build` -> `dist/` scan and header check.
2. Playwright (iphone, pixel, desktop, vi-dark) with axe against `vite preview`.
3. Push to `main` -> Netlify production build runs steps 1 (build:ci in the empty environment); a failure never
   publishes -> post-deploy smoke E2E (`tests/e2e/smoke.prod.spec.ts`: load, sample dataset, score, dashboard, kit
   download) -> instant rollback on failure (Deploy Previews off, D2).
4. No paid LLM eval (D4).

**Release checklist (QA sign-off; Security signs separately):** all CI green with the skip list printed; golden
diffs reviewed by a human; canary and secret checks green (mutation checks included); H1/H2 exact; parity goldens
green and the owner's X2-X4 recorded; docs/07 T1-T10 green on the current deploy; N1-N9 and N17 green; CN1-CN71
mapped to green files (any not yet implemented is listed as NOT RUN, never green); axe zero serious/critical on
every route; performance budgets recorded on a phone profile and a real device; real-device and screen-reader notes
recorded; VI sample sheet reviewed by the owner when copy changed. Failures are reported with the exact command and
output.

## Decisions

- Vitest plus golden files are the backbone, because Mise generates code (SQL, M, DAX, Tableau) and every emitter is
  snapshot-tested; SQL/M parity goldens decide any difference between DuckDB and Power Query.
- The canary and the `dist/` scan are the automated proof of the privacy promise; both have mutation checks.
- Playwright on iPhone 14 and Pixel 7 profiles with axe on every route; real devices before release.
- Mocks for Anthropic, GitHub and the World Bank; nothing in CI spends money or touches a real repo (D4, D15).
- The digit/placeholder validator tests gate any change to the insight prompt or model; the owner re-reviews the VI
  sample sheet.

## Sources

- Playwright emulation: https://playwright.dev/docs/emulation
- Playwright accessibility testing with axe: https://playwright.dev/docs/accessibility-testing
- Vitest: https://vitest.dev/guide/
- fast-check: https://fast-check.dev/
- MSW: https://mswjs.io/docs/
- axe-core: https://github.com/dequelabs/axe-core
- WCAG 2.2: https://www.w3.org/TR/WCAG22/
- Understanding 2.5.8 Target Size (Minimum): https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html
- ECharts accessibility: https://echarts.apache.org/handbook/en/best-practices/aria/
- MDN `prefers-reduced-motion`: https://developer.mozilla.org/en-US/docs/Web/CSS/@media/prefers-reduced-motion
- Lighthouse 12 (PWA category removed): https://developer.chrome.com/blog/lighthouse-12-0
- Internal: docs/02 (Health Score, parity), docs/07 (headers, T1-T12), docs/08 (§5.3, §5.4, AC1.10), docs/11 §7,
  ADR 0003, 0004, 0006, 0007; `knowledge/qa-engineer/docs/playwright-emulation-and-accessibility.md`

## E2E results, 2026-12-11 (qa-engineer, first full run)

Suite: `playwright.config.ts`, `tests/e2e/*.spec.ts` (layout-and-links, flow, agents, axe, service-worker), fixtures in
`tests/fixtures/`. `npm run e2e` builds, serves `vite preview` on :4173 (normal build) and :4174 (build with a FAKE
Supabase URL/key, only to drive `/agents` with a mocked session) and runs 3 projects: iPhone 14, Pixel 7 (both Chromium
with the device profile; **no WebKit is installed, so Safari-only bugs are not covered**) and desktop. `/api/*` and
Supabase are mocked; nothing leaves localhost (asserted). Result: **119 passed, 24 failed, 1 skipped** (the 44 px phone check
is skipped on desktop by design). Vitest `tests/functions/agents-approve` + `agents-auth`: 32/32 pass (blobs -> tree ->
commit -> PATCH ref `force:false`, stale, lost-response reconcile, concurrent Approve).

The 24 failures are 8 distinct failing tests x 3 projects; each is a product finding (F1 to F7), not a flaky test:

| ID | Sev | Finding | Owner |
|---|---|---|---|
| F1 | high | Dashboard on a phone is wider than the screen: layout viewport becomes 708 px on a 412 px Pixel 7 (`.dash-kpi` cards overflow), so sheets and the page are zoomed out and pointer clicks on sheet buttons ("Copy Power Query M", AI switch) are intercepted by the scrim. axe adds `scrollable-region-focusable` on `.dash-kpis`. | frontend-engineer, dataviz-designer |
| F2 | medium | The Auto-Clean Before/After preview shows the internal `_mise_row` column. | frontend-engineer |
| F3 | medium | Agent Console: after Approve, `approve()` calls `show()` which runs `setResult(null)`, so "Committed xxxxxxx." and the stale message never stay on screen. | agent-console-engineer |
| F4 | high (a11y) | EN/VI buttons: aria-label "English"/"Tiếng Việt" vs visible "EN"/"VI" fails WCAG 2.5.3 (axe `label-content-name-mismatch`, serious) on every route. | frontend-engineer / ux |
| F5 | medium (a11y) | VI date-order sheet: `.tag` text and the autofocus button fail colour contrast (serious). | ui-designer-appleliquid-glass |
| F6 | high | Offline, opening a file fails ("We couldn't read this file"): `openBrowserDb` dynamically imports four `?url` modules, but `isPrecacheable` drops `duckdb-mvp-*.js` and `duckdb-browser-mvp.worker-*.js` (62 and 75 byte shims) with its `/duckdb-(browser-)?mvp/` regex, so `import()` fails offline. | pwa-mobile-expert (or data-profiling-engineer: import only the selected bundle) |
| F7 | info | Reported first-load "WebAssembly compilation aborted" with the SW active did **not reproduce** (see below). | pwa-mobile-expert |
| F9 | low | Header has no How it works / Resources links (footer only). Not required by docs/ux/03 sections 7 and 8. | owner decision |

Other facts: canary test passed (no `Notes`, order id or customer value in the `/api/insights` body, no Authorization or
cookie header); interview 02 golden CSV scores 86.1 -> 98.3 in the UI; messy demo is 85.5 -> 97.9 (provisional until the
date order is answered); kit zip contains README, recipe.pq, measures.dax, calculated_fields.md, star_schema.md,
mise.recipe.json and the cleaned CSV, with no secrets; non-super_admin (403) sees the gate and no console markup.

First-load wasm failure: tried (1) upload while the SW installs (page fetches the wasm itself), (2) upload after the SW
controls the page (wasm served from the precache, `fromServiceWorker` true), (3) a throttling proxy at 8 and 2 MB/s with an
upload 8 s after load (SW activates mid-stream), (4) gzip wasm with and without Content-Length, (5) CPU throttle 6x. All
worked; the wasm is 34 MB, served `application/wasm`. Not tried (not available here): WebKit/iOS, real Netlify edge, a low
storage quota, an SW update while an old SW streams the wasm. Remaining hypotheses: the cached 34 MB Response being evicted or
truncated under storage pressure on a phone, or a new SW calling `skipWaiting` + `clientsClaim` while the page streams the
wasm. Next step is a Pixel/iPhone run against a deploy.

## Release sign-off run, 2026-12-11 (qa-engineer, after fixes F1 to F6)

Commands: typecheck, lint, check:boundaries (all clean); `npx vitest run` 56 files, 819 passed, 1 skipped (one earlier run
had 2 transient failures while netlify-engineer and agent-console-engineer were editing; re-run clean); `npm run build`;
`npx playwright test --trace off` on iPhone 14, Pixel 7 and desktop: **152 passed, 0 failed, 1 skipped** (44 px check, desktop).
One earlier full run had two `flow.spec.ts` timeouts under load; both pass alone and in the next full run (not reproduced).

| ID | Status |
|---|---|
| F1 phone dashboard overflow | fixed (E2E + axe pass) |
| F2 `_mise_row` in preview | fixed |
| F3 Approve result vanishes | fixed |
| F4 EN/VI label-in-name | fixed |
| F5 VI date sheet contrast | fixed |
| F6 offline file open | fixed (offline test + bundle selection test pass) |
| F7 first-load wasm abort | **open**: not reproduced here; needs a real iPhone and Pixel against a deploy |
| F9 header links | resolved: header now has How it works and Resources (test updated) |
| F10 (new, low) | zod 4 JIT probe `Function('')` logs a Trusted Types console error on `/agents`; caught, console renders. Fix: `z.config({ jitless: true })` (frontend-engineer) |

New test R2 `tests/e2e/agents-csp.spec.ts`: injects the `/agents*` block of `dist/_headers` (including
`require-trusted-types-for 'script'; trusted-types 'none'`) on the document response; the console renders, no
`securitypolicyviolation`, no page errors; the F10 message is tolerated by exact match and annotated.

Owner must check manually (not automatable here):
1. Real iPhone (Safari) and Android (Chrome): install, offline open of a file, first-load wasm (F7), VoiceOver/TalkBack.
2. WebKit: no WebKit is installed here, so iPhone 14 runs as Chromium; Safari-only bugs are uncovered.
3. Power BI Desktop and Tableau Public: open a Starter Kit for 3 fixtures and compare to README values
   (`cross-tool-verification`, record in `docs/verification/<date>.md`).
4. First deploy: run `scripts/check-headers.sh` against the live site (CSP per route, Supabase origin in connect-src).
5. Vietnamese copy review (D4) if copy changed.
