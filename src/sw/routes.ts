// Pure routing rules for the service worker (no Workbox, no DOM), so they can be unit-tested.
// Binding: docs/decisions.md D16 + D17, docs/06 "Service worker". Owner: pwa-mobile-expert.
//
// Rule of thumb: nothing under /api/* is ever cached, with ONE documented exception (D16): GET
// /api/worldbank 200 responses, the public World Bank sample datasets. /api/insights, /api/agents/*,
// /auth/v1/*, /account/* and /agents/* are never cached and never answered by a navigation fallback.

/** Public client routes (same list as the SPA redirects in netlify.toml, which has no catch-all). */
export const PUBLIC_ROUTES = ['/', '/clean', '/dashboard', '/kit', '/learn', '/how-it-works', '/resources'] as const;

/** Navigations the SPA fallback (index.html) may answer. Exact paths only. */
export const NAV_ALLOWLIST: RegExp[] = [/^\/$/, /^\/(clean|dashboard|kit|learn|how-it-works|resources)\/?$/];

/** Navigations the fallback must never answer (docs/06 final list). */
export const NAV_DENYLIST: RegExp[] = [/^\/api\//, /^\/auth\/v1\//, /^\/rest\//, /^\/account(\/|$)/, /^\/agents(\/|$)/];

export const WORLDBANK_CACHE = 'worldbank-samples-v1';
export const WORLDBANK_MAX_ENTRIES = 20;
export const WORLDBANK_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;
export const OFFLINE_URL = '/offline.html';
export const SHELL_URL = '/index.html';

export function isDenylistedNavigation(pathname: string): boolean {
  return NAV_DENYLIST.some((re) => re.test(pathname));
}

/** True when the SPA shell (index.html) may answer this navigation. */
export function isPublicNavigation(pathname: string): boolean {
  return !isDenylistedNavigation(pathname) && NAV_ALLOWLIST.some((re) => re.test(pathname));
}

/**
 * The single runtime-cache exception (D16): same-origin GET /api/worldbank (optionally /api/worldbank/...),
 * never a request that carries credentials. Exact prefix, not a broad /api/ match.
 */
export function isWorldBankRequest(
  url: URL,
  method: string,
  selfOrigin: string,
  hasAuthorization = false,
): boolean {
  return (
    method === 'GET' &&
    url.origin === selfOrigin &&
    !hasAuthorization &&
    (url.pathname === '/api/worldbank' || url.pathname.startsWith('/api/worldbank/'))
  );
}

/** Only HTTP 200 is stored (Workbox CacheableResponsePlugin statuses). */
export const CACHEABLE_STATUSES = [200];

/**
 * Precache filter. `path` is the build-relative URL ("index.html", "assets/x.js", "samples/a.csv").
 * Keeps account.html / agents.html (one-time tokens, owner-only) and anything API-ish out of the precache.
 * Only the "eh" DuckDB-WASM bundle is precached: mvp is a ~39 MB fallback for browsers without
 * WebAssembly exception handling (none we support); precaching both would be ~73 MB on a phone.
 */
export function isPrecacheable(path: string): boolean {
  const p = '/' + path.replace(/^\/+/, '');
  if (isDenylistedNavigation(p) || /^\/(account|agents)\.html$/.test(p)) return false;
  if (p === '/404.html') return false;
  if (/duckdb-(browser-)?mvp/.test(p) || /duckdb-coi/.test(p)) return false;
  return true;
}
