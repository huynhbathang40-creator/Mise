// Mise service worker (vite-plugin-pwa, strategy injectManifest). Owner: pwa-mobile-expert. Deny-listed for agents (src/sw/**).
// Binding: D16 (World Bank samples are the ONLY cached /api/* response), D17 (auth/account never cached), docs/06.
import { cleanupOutdatedCaches, createHandlerBoundToURL, matchPrecache, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { StaleWhileRevalidate } from 'workbox-strategies';
import { ExpirationPlugin } from 'workbox-expiration';
import { CacheableResponsePlugin } from 'workbox-cacheable-response';
import { clientsClaim } from 'workbox-core';
import {
  CACHEABLE_STATUSES,
  NAV_ALLOWLIST,
  NAV_DENYLIST,
  OFFLINE_URL,
  SHELL_URL,
  WORLDBANK_CACHE,
  WORLDBANK_MAX_AGE_SECONDS,
  WORLDBANK_MAX_ENTRIES,
  isDenylistedNavigation,
  isWorldBankRequest,
} from './routes.ts';

// Minimal typing: the project tsconfig has the DOM lib, not WebWorker.
declare const self: {
  __WB_MANIFEST: Array<string | { url: string; revision: string | null }>;
  location: Location;
  skipWaiting(): Promise<void>;
  addEventListener(type: 'message', listener: (event: { data?: unknown }) => void): void;
};

// Prompt-to-update: a new worker waits until the user taps "Reload" (the page posts SKIP_WAITING).
self.addEventListener('message', (event) => {
  const data = event.data as { type?: string } | undefined;
  if (data?.type === 'SKIP_WAITING') void self.skipWaiting();
});
clientsClaim();
cleanupOutdatedCaches();

// App shell, JS/CSS, icons, ECharts, SheetJS, the DuckDB-WASM eh bundle and public/samples/*.csv.
// account.html and agents.html are filtered out at build time (isPrecacheable).
precacheAndRoute(self.__WB_MANIFEST);

// Public SPA routes: answered by the precached index.html. The denylist wins over the allowlist.
registerRoute(
  new NavigationRoute(createHandlerBoundToURL(SHELL_URL), { allowlist: NAV_ALLOWLIST, denylist: NAV_DENYLIST }),
);

// Any other navigation (an unknown public path): network first, the offline page only when the network fails.
// /api, /auth/v1, /account and /agents navigations are not routed at all: offline they get the browser's own error.
registerRoute(
  ({ request, url }) =>
    request.mode === 'navigate' && url.origin === self.location.origin && !isDenylistedNavigation(url.pathname),
  async ({ request }) => {
    try {
      return await fetch(request);
    } catch {
      return (await matchPrecache(OFFLINE_URL)) ?? Response.error();
    }
  },
);

// D16: the ONLY runtime-cached /api/* route. Public World Bank sample datasets, GET, own origin, HTTP 200 only.
registerRoute(
  ({ url, request }) =>
    isWorldBankRequest(url, request.method, self.location.origin, request.headers.has('Authorization')),
  new StaleWhileRevalidate({
    cacheName: WORLDBANK_CACHE,
    plugins: [
      new CacheableResponsePlugin({ statuses: CACHEABLE_STATUSES }),
      new ExpirationPlugin({
        maxEntries: WORLDBANK_MAX_ENTRIES,
        maxAgeSeconds: WORLDBANK_MAX_AGE_SECONDS,
        purgeOnQuotaError: true,
      }),
    ],
  }),
);
// Everything else (/api/insights, /api/agents/*, /auth/v1/*, Supabase cross-origin) has no route: plain network.
