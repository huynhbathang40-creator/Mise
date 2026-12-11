# 0003: `/agents` entry, account screens and one CSP per response

Status: accepted
Date: 2026-12-11

## Context
The public app's privacy backstop is a CSP with `connect-src 'self'`: even a bug cannot send data to
another origin. Supabase Auth lives on another origin (`https://<ref>.supabase.co`), so a strict CSP
blocks login. Interview 01 proposed a separate `/agents` HTML entry with its own CSP. Interview 04
(G1) showed why a second CSP header does not help: the browser enforces every CSP it receives, so two
headers on one response still block Supabase; each response must carry exactly one CSP. Vera preferred
a same-site rewrite of `/auth/v1/*` to Supabase so the whole site keeps `'self'`.

D15 accepts that rewrite **if it is tested**, and otherwise a separate CSP for `/agents`. D17 then
added optional end-user accounts, so login now appears for the public too, not only on `/agents`. That
changes the fallback: a separate CSP for `/agents` alone no longer covers every login screen. D17 also
keeps every core feature (upload, clean, dashboard, insights, Starter Kit) free of any account, so the
data pages never need to talk to Supabase. Workers take their CSP from their own script response, so
`/assets/*` needs the strict policy too (interview 04, R7). D16 makes `start_url` `/`. VS2 (docs/08 §5.4)
settled the rewrite test (T1 to T12) and the rule that picks the path; docs/07 holds the prototype steps.
This ADR was updated on 2026-12-11 to that rule and to the account routes of docs/11 §2.2.

## Decision
We will build the Agent Console as its own Vite HTML entry, `agents.html`, served at `/agents` and
`/agents/*`, with its code in `src/agents/` (ADR 0001). No public route imports it, so console code and
its dependencies never ship in the public bundle. This holds whichever CSP path below is chosen.

We will prefer one site-wide CSP with `connect-src 'self'` (path A) and make it depend on a tested
rewrite. Netlify proxies `/auth/v1/*` with status 200 (`force = true`) to `https://<ref>.supabase.co/auth/v1/:splat`,
placed before every other rule, and the browser creates the Supabase client with the site's own origin as its
URL, so every auth call is same-origin. The rewrite should be narrowed to the exact endpoints supabase-js uses
(`signup`, `token`, `logout`, `user`, `recover`, `verify`, `resend`, `authorize`, plus `health`), with a 404 guard
for the rest of `/auth/v1/*`. A `/rest/*` 404 guard is always on, so there is never a `/rest/v1/*` rewrite; the one
exception is the exact path `/rest/v1/rpc/delete_my_account`, added only if the owner accepts account deletion and
T12 passes (ADR 0008). The browser never reads `profiles` (the Functions do the role check, ADR 0008). Under path
A the account routes `/account/callback`, `/account/confirm` and `/account/reset` are SPA routes in `index.html`.

Path A is accepted only when the rewrite test in docs/08 §5.4 and docs/07 passes on a throwaway site and project.
We will follow the VS2 decision rule: if T1 to T10 pass, path A stands. Any failure of T2 (PKCE code exchange),
T5 (redirects passed through, not followed), T6 (a shared-cache hit on a token, user or verify reply), T7 (per-IP
auth limits collapse onto Netlify's addresses, or a forged `X-Forwarded-For` resets them), or T4 with
`bad_oauth_state` selects path B, with no retries by tweaking. A proxied reply served as `text/html` (T9) first
narrows the rewrite to the exact endpoints and is re-run; if it still fails, path B. A token whose `iss` is not
`https://<ref>.supabase.co/auth/v1` (T3) stops the test and returns to security-privacy-expert; we never pin our
own host as the issuer. T12 decides only whether account deletion ships, never the path.

If path B is selected, the data pages (`/`, `/clean`, `/dashboard`, `/kit`, `/learn`) and `/assets/*` keep exactly
`connect-src 'self'`. Every screen that talks to Supabase lives in a separate HTML entry with its own single CSP
that adds `https://<ref>.supabase.co` to `connect-src`: `account.html` at `/account/*` for sign-up, log-in,
log-out, forgot password and the same three return routes, and `agents.html` at `/agents/*`. The URLs do not
change between paths, so the Supabase redirect allow list and the Google redirect URI do not change either. The
data pages show the signed-in state from local storage only, link to `/account`, load no supabase-js and make no
Supabase request. Google sign-in is a top-level navigation, which `connect-src` and `form-action` do not govern,
so neither path needs Google in the CSP. Adding the Supabase origin to every page would need an owner decision.

In both paths every response carries exactly one CSP header, `/assets/*` carries the strict policy, and a CI or
post-deploy check (`curl -I` per route) fails when a route has zero or two CSP headers. The Netlify header rules
must not overlap for CSP; netlify-engineer chooses the rule layout and proves it with that check. Header rules
are probably not applied to proxied replies, so our `Cache-Control: no-store` on `/auth/v1/*` stays but is never
counted as a control: T6 proves the outcome (no cache hit, two-token test) instead.

## Consequences
Path A keeps the simplest privacy story: the whole site talks only to itself, and anyone can confirm
that in DevTools. Its cost is that our origin now forwards auth traffic to Supabase, so `'self'` alone
no longer proves "only Mise's own Functions"; a bug could post data to `/auth/v1/*`. That data would
land in our own Supabase project, not a stranger's, and the boundary check (ADR 0001) still confines
Supabase calls to `src/app/api/auth.ts`. Path B keeps the data pages strictly `'self'`, at the price of
two more HTML entries, a full page load between the app and the account screens, and a second header
block to maintain. Either way the console bundle stays out of the public download. Proxied replies carry no CSP
and no `nosniff` from us, which is why a proxied HTML page is a failure (T9), and why fewer proxied endpoints is
safer.

The service worker must not answer `/api/*`, `/auth/*`, `/rest/*`, `/account/*` or `/agents/*` from cache,
and its navigation fallback must deny them in both paths (pwa-mobile-expert, PW1; test T8). Security-privacy-expert signs off the final CSP strings (VS1). The auth
architecture itself, including how Functions read `profiles.role`, is ADR 0008.

## Alternatives considered
Adding the Supabase origin to the one public CSP was rejected while path B exists, because it weakens
the backstop on the very pages that hold user files. Two CSP headers on one page were rejected because
browsers intersect them (G1). A `<meta>` CSP per page was rejected because it cannot set
`frame-ancestors` and does not cover worker scripts. Netlify team login for `/agents` was rejected by
D1. Putting the console on a separate site was rejected by D1.
