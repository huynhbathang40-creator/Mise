# 08: Agent Console (chat with agents, Approve-to-commit)

## What it does

A page inside the deployed app at `/console`, for the **owner only**, that:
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
- Map `model` aliases to API model IDs: `opus` → `claude-opus-5-5`, `sonnet` → `claude-sonnet-5-5`,
  `haiku` → `claude-haiku-5-5`, `inherit`/missing → `claude-opus-5-5` (the current default). Show the resolved ID.

## 2. Chat

- `POST /api/console/chat` is a **streaming** Function (60 s, 20 MB). It proxies Claude streaming events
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
| Long task ("implement feature X") | `POST /api/console/jobs` creates `jobs/{id}` in Blobs (strong consistency) and invokes **`job-background`** (background Function, **15 min**). It returns 202 + the job id. |
| Progress | The background Function runs the tool loop and, after each model turn, appends events to `jobs/{id}` (or `jobs/{id}/events/{n}` to avoid write races). The UI **polls** `GET /api/console/jobs/{id}` every 2–3 s (sync Function, strong reads). |
| More than 15 min | Checkpoint the conversation in Blobs every turn. If the job nears 13 min, save and **re-invoke itself** (a new background invocation continues from the checkpoint), up to a max-turns cap. Use server-side **compaction** (beta) or context editing for very long loops. |
| Cancellation | The UI sets `jobs/{id}.cancel = true`. The loop checks it between turns. |
| Retries | Background functions auto-retry on error (after 1 min, then 2 min). Make the job **idempotent**: resume from the checkpoint, never duplicate proposals (`onlyIfNew` keys). |

A job's output is always proposals, never commits.

## 4. Approve → commit → redeploy

1. The UI shows each proposal as a **diff** (fetch the current file from GitHub and diff client-side).
   It shows the path list, rationale, agent, model and token cost.
2. The owner clicks **Approve** → `POST /api/console/approve {proposalId, expectedBaseSha}`.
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
6. **Safer variant (recommended default):** commit to a branch `agent/<proposal-id>`. Netlify
   builds a **deploy preview** (branch deploy). The owner checks it, then clicks **Promote**,
   which fast-forwards `main` (or merges via `POST /repos/{o}/{r}/merges`). Rollback = Netlify
   instant rollback, or a revert commit.

## 5. Security

### Login (who can use the console)
- End users never need an account. Only `/console` and `/api/console/*` are protected.
- Options, in order of preference:
  1. **Separate Netlify site for the console** (same repo, different build that includes the console
     routes and Functions), with **team login protection / private project**. Netlify verifies the
     login before the Function runs, and `context.user` (id, email) cannot be forged by headers.
     The public site then contains **no** console Functions at all, which is the smallest attack surface.
  2. Same site, with Netlify Identity (`@netlify/identity`, `getUser()` in Functions) or a GitHub OAuth
     login, plus an **allow-list of user ids/emails** (`CONSOLE_ALLOWED_USERS`). *(verify the current
     status of Netlify Identity before choosing.)*
- Every console Function checks: authenticated + on the allow-list. State-changing calls also check
  `Origin` equals the site URL, plus a CSRF token or SameSite=Strict cookie. Sessions expire (for
  example after 12 h).

### GitHub token
- **Fine-grained personal access token** with **Repository access: Only select repositories → this
  one repo**. Permissions: **Contents: Read and write** (Metadata: read is automatic). Nothing else:
  no Workflows, Actions, Administration or Secrets. Set an **expiry** (for example 90 days) and a rotation
  reminder.
- Better long-term: a **GitHub App** installed on only this repo, with short-lived installation
  tokens (1 h) and a commit author identity that is clearly "Mise Agent".
- Tokens cannot be scoped to paths, so **path restrictions are enforced by our Function** (below).
  Optionally add a GitHub **ruleset/branch protection** on `main` that requires PRs. Then use the
  branch + Promote (merge) flow, so even a stolen token cannot push to `main` directly.

### Path allow-list (server-side, before storing a proposal *and* before commit)
```ts
const ALLOW = ["src/**", "tests/**", "docs/**", "public/locales/**"];
const DENY  = [".claude/**", "netlify/**", "netlify.toml", ".github/**", "package.json",
               "package-lock.json", "scripts/**", ".env*", "**/*.pem", "vite.config.*"];
```
- Why DENY: changing Functions, build config, dependencies, CI or agent prompts could exfiltrate
  secrets at build or run time, or let an agent widen its own permissions. Changes there go
  through a normal human PR.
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

- Console as a separately protected Netlify site (team login), or the same site with an allow-listed login.
- Chat = streaming Function. Long tasks = background Function + Blobs checkpoints + polling.
- Agents can only *propose*. Approve does an atomic Git Data API commit (default: branch +
  deploy preview + Promote).
- Fine-grained PAT (one repo, Contents R/W, expiring), or a GitHub App. Server-side allow/deny path lists.
- Separate Anthropic workspaces with spend limits, plus rate limits and token budgets in Blobs.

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
- Netlify site protection / team login: https://docs.netlify.com/manage/security/secure-access-to-sites/password-protection/
- Netlify Identity in functions: https://docs.netlify.com/manage/security/secure-access-to-sites/identity/use-identity-in-functions
- GitHub REST, repository contents (create or update file): https://docs.github.com/en/rest/repos/contents
- GitHub REST, Git database (blobs, trees, commits, refs): https://docs.github.com/en/rest/git
- GitHub fine-grained personal access tokens: https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens#creating-a-fine-grained-personal-access-token
- Permissions required for fine-grained PATs: https://docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens
- GitHub Apps installation tokens: https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app
- GitHub rulesets: https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/about-rulesets
- OWASP CSRF prevention: https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html
