---
name: phase-b-build-gotchas
description: Findings from the Phase B netlify build (2026-12-11) that docs/07 did not predict; re-check before changing the build command or budget tests
metadata:
  type: project
---

- `NODE_ENV=production` in the `env -i` build command (docs/07 lists it) breaks the jsdom component tests (React `act` is missing in the production build). The toml omits it; `vite build` sets production itself.
  **Why:** found by running `NODE_ENV=production vitest run`. **How to apply:** keep NODE_ENV out of the `env -i` list unless the dom tests move off React's production bundle.
- The local `BlobsServer` (`@netlify/blobs/server`) is not atomic for parallel conditional writes (If-Match is checked, then the file is written, with awaits between). Budget concurrency tests use an in-memory atomic store; real contention is [U] until the first deploy.
- supabase-js and `src/app/api/auth.ts` legitimately contain `sb_secret_` and `service_role` (refusal guards), so `scripts/scan-secrets.mjs` matches key shapes and decodes JWT payloads for dist/src; plain words are banned only in `netlify/functions/**` (CN14).
- Path B chosen (docs say path A is untested); netlify.toml keeps `<PROJECT-REF>` until the owner runs `check-supabase-origin.mjs --write`; the build fails until then.
