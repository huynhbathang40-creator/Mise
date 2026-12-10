# 08: Agent Console (chat with agents, Approve-to-commit)

> **Owner decisions D1, D2, D3, D5 ([decisions.md](decisions.md)) override the options below:** the console
> is on the same site at `/agents`, protected by Supabase login (`super_admin` only); Approve commits
> straight to `main` (no branch, preview or Promote); auth uses a fine-grained PAT (this repo only,
> Contents R/W, 90 days); and chat uses each agent's own model.

## What it does

A page inside the deployed app at `/agents`, for the **owner only**, that:
1. Lists every agent in `.claude/agents/*.md` with its **name, model and personality**.
2. Lets the owner **chat** with any agent. The Claude API is called only from a Netlify Function,
   and the key lives in an environment variable.
3. Lets an agent **propose code changes**. Nothing is committed until the owner reviews the
   diff and clicks **Approve**. The commit to GitHub triggers a Netlify redeploy.

## 1. Listing agents

Claude Code subagent files are Markdown with YAML frontmatter:

```markdown
---
name: data-engine-expert
description: DuckDB-WASM and recipe specialist. Use for profiling, cleaning and Power Query export.
model: opus            # optional: an alias (sonnet, opus, haiku), a model ID, or "inherit"
tools: Read, Edit, Bash   # optional
---
You are a meticulous data engineer... (system prompt = "personality")
```

- **At build time** (`scripts/build-agents.ts` in the Netlify build command), parse the
  frontmatter with `gray-matter` and emit `agents.json`: `{name, description, model, tools, prompt_sha, prompt}`.
  Bundle it into the console Functions (or `included_files`), not into a public static path, because
  the prompts may describe internals.
- "Personality" in the UI = `description` + the first paragraph of the body. The full prompt
  is used as the `system` prompt when chatting.
- **Chat uses each agent's own model from its file (D5).** Map `model` aliases to API model IDs: `opus` → `claude-opus-5-5`, `sonnet` → `claude-sonnet-5-5`,
  `haiku` → `claude-haiku-5-5`, `inherit`/missing → `claude-sonnet-5-5` (cheapest safe default for the console). Show the resolved ID.

## 2. Chat

- `POST /api/agents/chat` is a **streaming** Function (60 s, 20 MB). It proxies Claude streaming events
  (SSE) to the browser with `client.messages.stream(...)`. System = the agent prompt (cache it with
  `cache_control`), messages = the conversation held in the browser (sent each turn) or stored in Blobs
  under the session id.
- Tools given to agents in the console (server-side, implemented by us):
  - `read_file(path)`: reads from GitHub (`GET /repos/{o}/{r}/contents/{path}?ref=main`). Allowed only
    inside the **read allow-list**.
  - `list_files(dir)`: same, via the Git Trees API.
  - `propose_change({title, rationale, files: [{path, action: "create"|"update"|"delete", content}]})`:
    **does not write to GitHub.** It validates the change and stores a *proposal* in Blobs
    (status `pending`), then returns the proposal id to the model.
- Agents never get a generic shell, network or `commit` tool. Committing is a **human action** only.
- Note on models: Opus 5.5 does not accept forced `tool_choice` (`any`/`tool`). Use `auto` and steer
  in the prompt. Handle `stop_reason: "refusal"` with `fallbacks: "default"` (server-side fallback beta),
  and set `effort` explicitly (default `medium`).

## 3. Long agent jobs within Netlify's limits

A multi-step tool loop can exceed the **60 s** streaming limit. Pattern:

| Step | Mechanism |
|---|---|
| Short chat turn (≤ about 45 s) | The streaming Function directly |
| Long task ("implement feature X") | `POST /api/agents/jobs` creates `jobs/{id}` in Blobs (strong consistency) and invokes **`job-background`** (background Function, **15 min**). It returns 202 + the job id. |
| Progress | The background Function runs the tool loop and, after each model turn, appends events to `jobs/{id}` (or `jobs/{id}/events/{n}` to avoid write races). The UI **polls** `GET /api/agents/jobs/{id}` every 2–3 s (sync Function, strong reads). |
| More than 15 min | Checkpoint the conversation in Blobs every turn. If the job nears 13 min, save and **re-invoke itself** (a new background invocation continues from the checkpoint), up to a max-turns cap. Use server-side **compaction** (beta) or context editing for very long loops. |
| Cancellation | The UI sets `jobs/{id}.cancel = true`. The loop checks it between turns. |
| Retries | Background functions auto-retry on error (after 1 min, then 2 min). Make the job **idempotent**: resume from the checkpoint, never duplicate proposals (`onlyIfNew` keys). |

A job's output is always proposals, never commits.

## 4. Approve → commit → redeploy

1. The UI shows each proposal as a **diff** (fetch the current file from GitHub and diff client-side).
   It shows the path list, rationale, agent, model and token cost.
2. The owner clicks **Approve** → `POST /api/agents/approve {proposalId, expectedBaseSha}`.
3. The Function **re-checks everything server-side**: auth, CSRF/origin, proposal status `pending`,
   path allow-list, size and count limits, and that `main` has not moved (`expectedBaseSha`). If it has
   moved, the proposal is shown as "stale, re-run".
4. Commit **atomically** with the Git Data API (multi-file, one commit):
   `GET /git/ref/heads/main` → `POST /git/blobs` (per file) → `POST /git/trees` (`base_tree` = head tree) →
   `POST /git/commits` (`parents: [head]`, message includes the proposal id + agent name) →
   `PATCH /git/refs/heads/main` (`force: false`). For a single file, `PUT /repos/{o}/{r}/contents/{path}`
   (with `sha` of the current file when updating) is simpler, but parallel Contents API writes conflict,
   so prefer the Git Data API.
5. Netlify continuous deployment builds on push to `main` → production redeploy. (If the repo is
   not linked, POST to a **build hook** instead.) Record `{commitSha, deployUrl}` on the proposal
   (status `committed`).
6. **No branch, no deploy preview, no Promote (D2).** Deploy Previews are turned off in Netlify.
   Safeguards instead: the deny list, size/count caps, the diff review, a secret scan and the test
   suite in the Netlify build (a failed build never publishes, so production keeps the last good
   deploy), and **rollback** = Netlify instant rollback plus a revert commit made the same way.

## 5. Security

### Login (who can use the console), decision D1
- End users never need an account. Only `/agents` and `/api/agents/*` are protected.
- **Same Netlify site, Supabase Auth, `super_admin` role only.** Supabase is added in a later step.
  - The browser signs in with `@supabase/supabase-js` (public URL + anon/publishable key only) and
    sends `Authorization: Bearer <access_token>` to `/api/agents/*`.
  - Every console Function verifies the JWT **server-side** (signature against the project JWKS, or
    `supabase.auth.getUser(token)`), checks expiry, and requires `app_metadata.role === "super_admin"`.
    **Never trust `user_metadata`** (users can edit it). The service-role key is not needed and never
    reaches the browser.
  - Grant the role only from the Supabase dashboard or SQL (`raw_app_meta_data`). Disable public sign-ups
    or leave them harmless, because without the role nothing works.
  - State-changing calls also check `Origin` equals the site URL. Short session lifetime (for example 12 h).
- The `/agents` UI route is only a shell; hiding it is not security. The Functions are the gate.

### GitHub token
- **Fine-grained personal access token** with **Repository access: Only select repositories → this
  one repo**. Permissions: **Contents: Read and write** (Metadata: read is automatic). Nothing else:
  no Workflows, Actions, Administration or Secrets. Set an **expiry** (for example 90 days) and a rotation
  reminder.
- **Decision D3:** fine-grained PAT, this repo only, Contents: Read and write, **90-day expiry** with a
  rotation reminder (an Orchestrator task 2 weeks before expiry). Not a GitHub App.
- Tokens cannot be scoped to paths, so **path restrictions are enforced by our Function** (below).
  Approve pushes straight to `main` (D2), so do **not** add a ruleset that requires PRs on `main`.

### Path allow-list (server-side, before storing a proposal *and* before commit)
```ts
const ALLOW = ["src/**", "tests/**", "docs/**", "public/locales/**"];
const DENY  = [".claude/**", "CLAUDE.md", "knowledge/**", "docs/decisions.md", "netlify/**", "netlify.toml", ".github/**", "package.json",
               "package-lock.json", "scripts/**", "**/.env*", "**/*.pem", "vite.config.*"];
```
- Why DENY: changing Functions, build config, dependencies, CI or agent prompts could exfiltrate
  secrets at build or run time, or let an agent widen its own permissions. Changes there go
  through a normal human PR.
- `CLAUDE.md`, `knowledge/**` and `docs/decisions.md` are denied too: agents are told to trust their
  knowledge folder over memory and the decisions over everything, so editing them would be
  self-modification by another route (added 2026-12-10).
- Normalize paths (`posix.normalize`, reject `..`, absolute paths, backslashes, NUL, and leading `/`).
  Match with a glob library. Limit to 20 files and 200 KB per proposal, text files only (UTF-8 check).
- Optional content checks: block strings like `ANTHROPIC_API_KEY`, `process.env`, `Netlify.env`,
  `fetch('http` in `src/**` diffs, or flag them for extra review.

### Secrets never in the browser
- `ANTHROPIC_AGENT_KEY`, `GITHUB_TOKEN`: Netlify env vars marked secret, **Functions scope,
  production context only**. Never `VITE_*` (Vite inlines `VITE_*` into the client bundle).
- The browser only ever receives model text, diffs and ids.
- Add a CI check that greps `dist/` for `sk-ant-` / `github_pat_` and fails the build.

### Rate and spend limits
- `config.rateLimit` on console Functions (for example 30 req/min per IP) plus per-user counters in Blobs.
- **A separate Anthropic workspace for the console with its own monthly spend limit** (set in the
  Claude Console). It is separate from the public insights workspace, so agent experiments cannot
  starve the app.
- Per-job caps: `max_tokens`, max turns (for example 40), a task budget (`output_config.task_budget`, beta)
  for long loops, and a daily token budget counter in Blobs with a hard stop.
- Log every call (agent, model, input/output/cached tokens, cost estimate) to Blobs and show
  "spent today / this month" in the console header.

### Prompt-injection hygiene
- Agents read repo files, which are trusted but could contain injected text in docs. The only effect
  an agent can have is a *proposal*, and a human reviews every diff, so injection cannot reach
  `main` without approval.
- User datasets are **never** sent to the Agent Console.

## Decisions

- Console at `/agents` on the same site, Supabase login, `super_admin` role only (D1).
- Chat = streaming Function with each agent's own model (D5). Long tasks = background Function + Blobs checkpoints + polling.
- Agents can only *propose*. Approve does one atomic Git Data API commit **straight to `main`**; no branch, preview or Promote; Deploy Previews off (D2).
- Fine-grained PAT (this repo only, Contents R/W, 90 days). Server-side allow/deny path lists (D3).
- Separate Anthropic workspace for the console with an owner-set spend limit, plus rate limits and token budgets in Blobs (D5).

## Sources

- Claude Code subagents (frontmatter: name, description, tools, model): https://code.claude.com/docs/en/sub-agents
- Claude Messages API / streaming / tool use: https://platform.claude.com/docs/en/build-with-claude/streaming , https://platform.claude.com/docs/en/agents-and-tools/tool-use/overview
- Claude models (IDs, Opus 5.5 behaviour): https://platform.claude.com/docs/en/about-claude/models/overview
- Claude Console workspaces and spend limits: https://support.claude.com/en/articles/9796807-creating-and-managing-workspaces
- Claude rate limits and usage tiers: https://platform.claude.com/docs/en/api/rate-limits
- Netlify Functions API (streaming, background, rateLimit, context.user): https://docs.netlify.com/build/functions/api/
- Netlify Background Functions (15 min, retries): https://docs.netlify.com/build/functions/background-functions/
- Netlify Blobs (consistency, conditional writes): https://docs.netlify.com/build/data-and-storage/netlify-blobs/
- Netlify build hooks: https://docs.netlify.com/build/configure-builds/build-hooks/
- Supabase Auth, JWTs and `app_metadata`: https://supabase.com/docs/guides/auth/jwts
- Supabase custom claims / RBAC: https://supabase.com/docs/guides/database/postgres/custom-claims-and-role-based-access-control-rbac
- Netlify site protection / team login (not used, D1): https://docs.netlify.com/manage/security/secure-access-to-sites/password-protection/
- Netlify Identity in functions: https://docs.netlify.com/manage/security/secure-access-to-sites/identity/use-identity-in-functions
- GitHub REST, repository contents (create or update file): https://docs.github.com/en/rest/repos/contents
- GitHub REST, Git database (blobs, trees, commits, refs): https://docs.github.com/en/rest/git
- GitHub fine-grained personal access tokens: https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens#creating-a-fine-grained-personal-access-token
- Permissions required for fine-grained PATs: https://docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens
- GitHub Apps installation tokens: https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app
- GitHub rulesets: https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/about-rulesets
- OWASP CSRF prevention: https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html
