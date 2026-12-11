# Netlify environment variables, custom headers and Blobs

Retrieved 2026-12-10.

Sources:
- Environment variables overview: https://docs.netlify.com/build/environment-variables/overview/
- Custom headers: https://docs.netlify.com/manage/routing/headers/
- Netlify Blobs: https://docs.netlify.com/build/data-and-storage/netlify-blobs/
- @netlify/blobs 11.1.13 types (`getStore`, `BlobsServer` in `@netlify/blobs/server`)

## Environment variables

- Two kinds: **site** and **shared** (team-wide). A site variable overrides a shared one.
- Each variable has a key, **scopes** and **contextual values** (Production, Deploy Previews,
  Branch deploys, Preview server, Local development, or a specific branch / `release/*` prefix).
- **Scopes (Builds / Functions / Runtime / Post processing) are a Pro and Enterprise
  feature.** On the **Free plan every variable is available to all scopes, including the
  build**.
  So a secret is visible to `npm run build`. Vite only inlines variables prefixed `VITE_` into the
  bundle, so **never give a secret a `VITE_` name**, and keep the build free of steps that print
  the environment.
- Mark secrets as "Contains secret values" (Secrets Controller).
- Variables set **in `netlify.toml`** are stored in the repository, **override** UI values, and are
  **not available to Functions**. Never put secrets there.
- Limits: keys must match `^[A-Za-z][A-Za-z0-9_]*$`, up to 255 characters; values up to 5,000 characters
  (functions also fall under AWS Lambda environment limits). Reserved read-only names can't be overridden.
- In a function: `Netlify.env.get('ANTHROPIC_INSIGHTS_KEY')` (runtime global) or `process.env`.
- Mise variables (updated 2026-12-11 for D15/D17, docs/08 §5.10): secrets (UI only, marked secret)
  `ANTHROPIC_INSIGHTS_KEY` (insights) and `ANTHROPIC_AGENT_KEY` (console), two keys in **one** Anthropic
  workspace with a $10/month limit, and `GITHUB_TOKEN` (fine-grained PAT). Public: `VITE_SUPABASE_URL`,
  `VITE_SUPABASE_PUBLISHABLE_KEY`. Plain: `AGENTS_OWNER_USER_ID`, `INSIGHTS_DAILY_TOKEN_BUDGET`,
  `AGENTS_DAILY_TOKEN_BUDGET`, `GITHUB_REPO`, `GITHUB_TOKEN_EXPIRES_AT`. **Never set:** `ANTHROPIC_API_KEY`,
  `ANTHROPIC_AUTH_TOKEN`, `SUPABASE_SERVICE_ROLE_KEY` / any `sb_secret_…`, `SUPABASE_JWT_SECRET` (tokens are
  checked with the public JWKS).

## Custom headers

- Use `_headers` in the publish directory or `[[headers]] for = "/*" [headers.values]` in `netlify.toml`.
- **Headers apply only to files Netlify serves itself. They are NOT applied to function
  (or edge function, or proxied) responses**, so every Mise function sets its own security
  headers (`examples/02`).
- Headers are global for all deploy contexts (copy a different `_headers` in the build command if
  ever needed; Mise doesn't need to).
- Netlify ignores custom values for `Accept-Ranges, Age, Allow, Alt-Svc, Connection,
  Content-Encoding, Content-Length, Content-Range, Date, Location, Server, Set-Cookie, Trailer,
  Transfer-Encoding, Upgrade`.
- Paths: `*` wildcard anywhere in a segment; `:placeholder` only at the start of a segment; you
  can't mix both in one segment.
- Multi-value headers: repeat the header in `_headers`, or use a multiline string in TOML. They are
  joined with commas.

## Netlify Blobs

- `getStore(name, { consistency, siteID, token })`. Inside Functions, `siteID`/`token` are
  set for you. `getDeployStore` is tied to one deploy.
- Methods: `set`, `setJSON(key, value, { metadata, onlyIfMatch, onlyIfNew })` returns
  `{ modified, etag }`; `get(key, { type: 'json'|'text'|'arrayBuffer'|'blob'|'stream', consistency })`;
  `getWithMetadata(key, { etag })`; `getMetadata`; `list({ prefix })`; `delete`.
- **Consistency:** the default is **eventual**. New blobs are visible immediately, but
  **updates and deletes can take up to 60 s** to reach every edge. Use `consistency: 'strong'`
  for job status and approval state (slower reads).
  The Netlify CLI always uses strong consistency.
- Last write wins, unless you use the conditional writes `onlyIfNew` / `onlyIfMatch: etag`
  (optimistic concurrency).
- Limits: store name ≤ 64 bytes and no `/` or `:`; key ≤ 600 bytes, not empty, not starting with `/`;
  object ≤ 5 GB; **metadata ≤ 2 KB**.
- **Every write replaces the metadata.** Carry it forward on updates (found by running `examples/01`).
- Local testing: `new BlobsServer({ directory, token }).start()` from `@netlify/blobs/server`, then
  `getStore({ name, siteID, token, apiURL, edgeURL, uncachedEdgeURL })` pointing at it.

## Examples

- `examples/01-job-store-with-etags.mts`: the Agent Console job record with `onlyIfNew`,
  `onlyIfMatch`, a stale writer rejected and metadata carried forward, on a real local BlobsServer.
- `examples/02-function-config-and-headers.mts`: a typed function with path, method and rateLimit
  config and its own security headers, run in-process with a key that never reaches the response.
- `examples/03-netlify.toml` + `03-check-netlify-toml.py`: Mise's path-A toml (exact `/auth/v1/*` rules,
  always-on `/rest/*` 404 guard, `/api/*` 404, `/agents`, SPA fallback; one CSP rule, HSTS, `/assets/*`
  caching, `sw.js` no-cache, manifest type) and a checker that catches secrets in toml, a functions directory
  other than `netlify/functions` or inside publish, `[context.deploy-preview]`/branch config (D2), ignored
  headers, a weak CSP, **any route matched by 0 or 2+ CSP rules**, a missing or late `/rest/*` guard, wildcard
  or `:splat` `/rest/` rules and proxies to anything but `<ref>.supabase.co` with the same path
  (docs/07 "netlify.toml" + VS2; updated 2026-12-11). Deploy Previews themselves are a UI switch: the toml
  cannot turn them off.
