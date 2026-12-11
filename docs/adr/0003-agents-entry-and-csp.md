# 0003: `/agents` entry, account screens and one CSP per response

Status: proposed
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
`/assets/*` needs the strict policy too (interview 04, R7). D16 makes `start_url` `/`.

## Decision
We will build the Agent Console as its own Vite HTML entry, `agents.html`, served at `/agents` and
`/agents/*`, with its code in `src/agents/` (ADR 0001). No public route imports it, so console code and
its dependencies never ship in the public bundle. This holds whichever CSP path below is chosen.

We will prefer one site-wide CSP with `connect-src 'self'` (path A) and make it depend on a tested
rewrite. Netlify proxies `/auth/v1/*` with status 200 to `https://<ref>.supabase.co/auth/v1/:splat`,
placed before the SPA fallback, and the browser creates the Supabase client with the site's own origin
as its URL, so every auth call is same-origin. Only `/auth/v1/*` is proxied; the browser never reads
`profiles` directly (the Functions do the role check, ADR 0008), so no `/rest/v1/*` rewrite is needed.
Path A is accepted only when the rewrite test passes on the production site for email sign-up,
log-in, token refresh, log-out and password recovery, for "Continue with Google" through the PKCE code
exchange, for error codes passing through unchanged, for responses never cached by the CDN or the
service worker, and for Supabase's per-IP auth rate limits not collapsing every user onto Netlify's
proxy addresses.

If any part of that test fails, we will use path B. The data pages (`/`, `/clean`, `/dashboard`,
`/kit`, `/learn`) keep exactly `connect-src 'self'`. Every screen that talks to Supabase lives in a
separate HTML entry with its own single CSP that adds `https://<ref>.supabase.co` to `connect-src`:
`account.html` at `/account/*` for sign-up, log-in, log-out, forgot password and the OAuth callback,
and `agents.html` at `/agents/*`. The data pages show the signed-in state from local storage only and
link to `/account`; they make no Supabase request. Google sign-in is a top-level navigation, which
`connect-src` and `form-action` do not govern, so neither path needs Google in the CSP.

In both paths every response carries exactly one CSP header, `/assets/*` carries the strict policy,
and a CI or post-deploy check (`curl -I` per route) fails when a route has zero or two CSP headers.
The Netlify header rules must not overlap for CSP; netlify-engineer chooses the rule layout and proves
it with that check.

## Consequences
Path A keeps the simplest privacy story: the whole site talks only to itself, and anyone can confirm
that in DevTools. Its cost is that our origin now forwards auth traffic to Supabase, so `'self'` alone
no longer proves "only Mise's own Functions"; a bug could post data to `/auth/v1/*`. That data would
land in our own Supabase project, not a stranger's, and the boundary check (ADR 0001) still confines
Supabase calls to `src/app/api/auth.ts`. Path B keeps the data pages strictly `'self'`, at the price of
two more HTML entries, a full page load between the app and the account screens, and a second header
block to maintain. Either way the console bundle stays out of the public download.

The service worker must not answer `/auth/v1/*`, `/account/*` callbacks or `/agents/*` from cache
(pwa-mobile-expert, PW1). Security-privacy-expert signs off the final CSP strings (VS1). The auth
architecture itself, including how Functions read `profiles.role`, is ADR 0008.

## Alternatives considered
Adding the Supabase origin to the one public CSP was rejected while path B exists, because it weakens
the backstop on the very pages that hold user files. Two CSP headers on one page were rejected because
browsers intersect them (G1). A `<meta>` CSP per page was rejected because it cannot set
`frame-ancestors` and does not cover worker scripts. Netlify team login for `/agents` was rejected by
D1. Putting the console on a separate site was rejected by D1.
