# Netlify Functions: limits, config, background and streaming

Retrieved 2026-12-10. @netlify/functions 7.0.0 types used in the examples.

Sources:
- Functions configuration: https://docs.netlify.com/build/functions/configuration/
- Functions API reference: https://docs.netlify.com/build/functions/api/
- Background Functions: https://docs.netlify.com/build/functions/background-functions/
- Rate limiting: https://docs.netlify.com/manage/security/secure-access-to-sites/rate-limiting/

## Default limits (configuration page)

| Setting | Default | Changeable |
|---|---|---|
| Memory | 1024 MB | Yes: `memory` 1024–4096 MB or `vcpu` 0.5–2.0 (billed linearly) |
| Synchronous execution | **60 s** | No |
| Scheduled execution | 30 s | No |
| Background execution | **15 min** | No |
| Buffered request/response payload | **6 MB** (binary is Base64-encoded, so about **4.5 MB** effective) | No |
| Streamed response payload | **20 MB** (and still 60 s) | No |
| Background request/response payload | **256 KB** | No |

## The `config` export

```ts
import type { Config, Context } from '@netlify/functions';
export default async (req: Request, context: Context) => new Response('ok');
export const config: Config = {
  path: '/api/insights',         // or an array; URLPattern syntax; named groups -> context.params
  method: 'POST',                // or an array
  excludedPath: ['/api/x/*.css'],
  preferStatic: false,           // true: only run when no static file matches
  background: false,             // true: client gets 202 at once, runs up to 15 min
  rateLimit: { windowLimit: 20, windowSize: 60, aggregateBy: ['ip', 'domain'] },
  // region: 'iad', memory: 2048 | vcpu: 1, schedule: '@daily' (not with path)
};
```

- With a custom `path`, the function is **only** available there, not at `/.netlify/functions/<name>`.
- `context`: `requestId`, `params`, `site {id,name,url}`, `server.region`, `geo`, `ip`, `cookies`,
  `waitUntil(promise)` (finishes work after the response is sent; it still counts against the
  time limit and billing).
  `context.user` (Netlify login on private or team-login sites, deployed on or after
  2026-10-05) is **not** Supabase. Don't use it for `/agents`.
- Put the functions directory **outside the publish directory**, so sources are not deployed.
- The Node runtime follows the build's Node version. Override it with `AWS_LAMBDA_JS_RUNTIME`
  (e.g. `nodejs24.x`).

## Background functions

- Turn them on with `config.background = true`. The older `-background` file suffix still works.
- The client gets **202** immediately. Results must go somewhere else (Netlify Blobs for Mise).
  **No streaming** (there is no response).
- Available on credit-based plans **including Free**.

## Streaming

Return a `Response` whose body is a `ReadableStream`; you can pass an upstream SSE
`res.body` straight through. The limits are still **60 s** and **20 MB**.
That fits Agent Console chat turns. Longer agent jobs go to background functions.

## Rate limiting (key facts for the Free plan)

- Code-based rules work on **all plans**, but the **Free/Starter/Personal plans get 2 rules
  per project** (Pro 5, Enterprise with HP Edge 100). Aggregation on Free is **per domain + IP**
  only; there is no global per-domain cap.
- Rules live in the function's `config.rateLimit`, and the function needs a `path`.
  **Function rate limits can't be set in `netlify.toml`.**
- `action: 'rate_limit'` (HTTP 429, the default) or `'rewrite'` with `to`. `windowSize` is in
  seconds, **max 180**.
- Enforcement is **not immediate**: it can take up to **10 s** after the threshold is crossed.
- **What this means for Mise:** the two rules go on the two paths that spend Anthropic money:
  `/api/insights` and `/api/agents/chat`.
  The other Functions (`/api/worldbank`, `/api/agents/jobs*`, `/api/agents/approve`) need their own
  limits: a counter in Blobs (per IP for `/api/worldbank`, per user for the console routes, which also
  check the Supabase token and `profiles.role`), the daily token budgets in Blobs and the one workspace's
  $10 spend limit as the backstop (D15, D17).
  This settles the "*(verify)* rate limiting on Free" open question in `docs/07`.
