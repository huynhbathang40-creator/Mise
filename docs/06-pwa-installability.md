# 06: Installable PWA on iPhone and Android

## Installability requirements

From MDN ("Making PWAs installable"):

- A **web app manifest** linked from **every page**: `<link rel="manifest" href="/manifest.webmanifest">`.
- Chromium browsers (Chrome, Edge, Samsung Internet) require these manifest members:
  - `name` or `short_name`
  - `icons` with a **192 px and a 512 px** icon
  - `start_url`
  - `display` and/or `display_override`
  - `prefer_related_applications` false or absent
- Served over **HTTPS** (or localhost / 127.0.0.1 in development). Netlify provides HTTPS.
- A service worker is **not strictly required** for installability any more, but we need one
  for offline use (below).

Platform behaviour (MDN, Oct 2026):

| Platform | How users install | Notes |
|---|---|---|
| **Android, Chrome (with Google Mobile Services)** | Install prompt / menu → installs a **WebAPK** (real launcher and app-switcher entry, appears in settings) | `beforeinstallprompt` lets us show our own **Install** button. `description` + `screenshots` in the manifest give a richer install sheet (Android only). |
| Android, Samsung Internet | WebAPK on Samsung devices | |
| Android, Firefox, Edge, Opera, Chrome without GMS | Browser-badged home-screen shortcut | |
| **iPhone / iPad, iOS 16.4+** | **Share → Add to Home Screen** in Safari, Chrome, Edge, Firefox or Orion | **No `beforeinstallprompt` on iOS.** Show a one-time illustrated hint ("Tap Share, then Add to Home Screen", EN + VI) when `navigator.standalone !== true` on iOS. |
| iOS ≤ 16.3 | Safari only | |
| Desktop | Chromium: install from the URL bar. Safari 17+ (macOS Sonoma): File → Add to Dock. Firefox: no manifest install. | |

## Manifest for Mise

```json
{
  "name": "Mise: data prep for Power BI & Tableau",
  "short_name": "Mise",
  "description": "Check, clean and chart messy CSV/Excel files privately on your phone.",
  "id": "/",
  "start_url": "/",
  "scope": "/",
  "display": "standalone",
  "display_override": ["window-controls-overlay", "standalone"],
  "background_color": "#ffffff",
  "theme_color": "#1f6f5c",
  "icons": [
    { "src": "/icons/192.png", "sizes": "192x192", "type": "image/png" },
    { "src": "/icons/512.png", "sizes": "512x512", "type": "image/png" },
    { "src": "/icons/maskable-512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable" }
  ],
  "screenshots": [
    { "src": "/screens/health.png", "sizes": "1080x1920", "type": "image/png", "form_factor": "narrow", "label": "Data Health Score" },
    { "src": "/screens/dashboard-wide.png", "sizes": "1920x1080", "type": "image/png", "form_factor": "wide", "label": "Dashboard" }
  ],
  "file_handlers": [
    { "action": "/open", "accept": { "text/csv": [".csv"], "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [".xlsx"] } }
  ],
  "share_target": {
    "action": "/share", "method": "POST", "enctype": "multipart/form-data",
    "params": { "files": [{ "name": "file", "accept": ["text/csv", ".csv", ".xlsx"] }] }
  }
}
```
- `share_target` (Android Chromium) lets users share a CSV from Gmail or Drive straight into Mise.
  The service worker handles the POST, stores the file in IndexedDB/OPFS (still local) and
  redirects to `/share`. `file_handlers` is desktop Chromium. Neither works on iOS, where the
  `<input type="file">` and drag-and-drop paths must always work. *(verify current support on
  each target before building.)*
- iOS extras in `<head>`: `<link rel="apple-touch-icon" href="/icons/apple-180.png">` (180×180, no
  transparency), `<meta name="apple-mobile-web-app-capable" content="yes">` (legacy but harmless),
  `<meta name="theme-color" ...>`, and `viewport-fit=cover` with `env(safe-area-inset-*)` padding for the notch.
- `start_url` is **`"/"`** (owner decision D16). The old `"/?source=pwa"` variant is dropped: both install
  fine, and we do not track installs. Launch mode is detected in code with `display-mode: standalone` /
  `navigator.standalone`, not through the URL. `id` stays `"/"`, so changing `start_url` later does not
  change the app identity.
- **`lang` is not used.** MDN lists `lang` (with `dir`, `iarc_rating_id`) as not implemented, so it was removed
  from the manifest above. Use the same icon set for a Vietnamese UI and change the language in the app, not
  the manifest (or add a localized manifest later).

## Service worker (offline strategy)

Use **vite-plugin-pwa** (Workbox) with `registerType: 'prompt'`:

| Resource | Strategy |
|---|---|
| App shell (HTML, JS, CSS, fonts, icons) | Precache (revisioned at build) |
| DuckDB-WASM `.wasm` + worker files (self-hosted, several MB) | Precache (preferred; see "Precache size limit"). Must be available offline, because the core feature works without network. |
| ECharts, SheetJS chunks | Precache (they are part of the build) |
| `/api/insights` | NetworkOnly. Offline means template insights. |
| `/api/worldbank` (public sample datasets) | **The single exception** (D16): StaleWhileRevalidate, see below |
| `/api/agents/*` | NetworkOnly, never cached |
| Supabase Auth routes (`/auth/v1/*` if rewritten) and the app's auth callback route | NetworkOnly, never cached, never a navigation fallback (see "Supabase Auth") |
| Any other `/api/*` | Not handled by the service worker (no route = browser default network) |

### World Bank offline-cache exception (D16)

D16 allows caching the **public World Bank sample dataset responses** and nothing else under `/api/*`.
This is the only exception to "never cache `/api/*`". It is public sample data, not user data, so the
privacy promise is unaffected.

| Setting | Value (proposal; *from memory of the Workbox API, verify when built*) |
|---|---|
| Route scope | Only `GET` requests whose path matches `^/api/worldbank(\?|/|$)` on our own origin. A URL pattern, not a broad `/api/` match. |
| Strategy | `StaleWhileRevalidate`: open samples work offline, refreshed in the background. |
| Cache name | `worldbank-samples-v1` (own cache, so it can be cleared on its own). |
| Expiration | `maxEntries: 20`, `maxAgeSeconds: 7 days` (the Function itself caches 24 h; the SW copy is only an offline fallback). `purgeOnQuotaError: true`. |
| Size cap | Workbox has no byte cap. Cap it by design: the proxy returns only the whitelisted sample indicators and limits row count, so 20 entries stay small (target below ~5 MB total; measure and report). |
| Cacheable status | `CacheableResponsePlugin({ statuses: [200] })`. Never cache errors, `401/403/429` or opaque responses. |
| Methods | `GET` only. |
| User controls | "Delete all local data" also deletes this cache. |

Hard rules:
- **No other `/api/*` response is ever cached**: not `/api/insights`, not `/api/agents/*`, not anything
  returned with an `Authorization` header. The World Bank route must not match requests that carry user data.
- Do not use a catch-all `/api/` runtime route. Add a Playwright test: after loading each endpoint once
  online, `caches.keys()` + `cache.keys()` must contain only `/api/worldbank` URLs.
- Document the exception in code next to the route, with a link to D16.

- Show an "Update available, reload" toast when a new SW is waiting (`registerType: 'prompt'`)
  so a user mid-cleaning never loses state.
- Persist recipes and dashboards in **IndexedDB**. Call `navigator.storage.persist()` after first
  install to reduce eviction risk. Keep a big working dataset in **OPFS** if we keep it across sessions.
- Storage caveat: Safari can evict script-writable storage for sites not used for a while, but
  home-screen web apps are treated as separate apps *(verify the current WebKit policy)*.
  Recipes are small and can be exported as `.mise.json`, so tell users to export important
  recipes.

## Precache size limit for the DuckDB `.wasm`

- Workbox's `maximumFileSizeToCacheInBytes` defaults to **2 MiB**. A larger file is **skipped without
  failing the build** (only a warning), so the DuckDB-WASM `.wasm` would silently be missing from the
  precache and the first offline analysis would break. *(From memory of vite-plugin-pwa/Workbox; the
  interview 05 answer says the same. Verify the default and the warning text on the version we install.)*
- Fix: set `workbox.maximumFileSizeToCacheInBytes` above the real size of the largest file (measure
  it; the DuckDB bundle is several MB), and keep `globPatterns` including `wasm`, so
  `**/*.{js,css,html,ico,png,svg,woff2,wasm}`.
- **Build check (fails the build):** after `vite build`, read the generated `sw.js` / precache manifest and
  assert that every `*.wasm` and DuckDB worker file in `dist/` is listed, and that none of `/api/`,
  `/auth/` or `/agents` data is. Also fail if the total precache size exceeds an agreed budget
  (report the number). Prove the offline path with the Playwright test in `knowledge` example 02.
- First-visit cost: the precache downloads the DuckDB bundle in the background on first load. It
  must not count against the first-load budget, and it must not block first paint (register the SW after load).
- Safari/iOS cache quotas are smaller than Chrome's *(memory; verify on a real iPhone)*: check the
  precache survives on iOS after closing the app.

## Supabase Auth on public pages (D17)

Login, sign-up, forgot password and **Continue with Google** now appear on public pages, so the service
worker must never interfere with auth. Everything in this section about Supabase's behaviour is
**from memory unless marked verified**; the `supabase-auth-engineer` owns the details (docs/11).

Service worker rules:
- Add to `navigateFallbackDenylist` (so the SPA `index.html` fallback never answers them):
  `[/^\/api\//, /^\/auth\/v1\//, /^\/auth\/callback/]`. Add the app's own callback route
  (the path chosen by `supabase-auth-engineer` and `frontend-engineer`; `/auth/callback` is a placeholder)
  and `/auth/v1/*` only if the Netlify rewrite to Supabase is adopted (Vera's preferred fix, untested; see
  docs/07, docs/08).
- The callback URL carries a one-time `code` (PKCE flow) or tokens in the URL. A stale precached
  `index.html` is fine for the SPA shell, but the **callback navigation must always reach the network
  (or the fresh shell)** and the page must exchange the code once. Do not cache any response for
  `/auth/*`, and do not add them to any runtime cache. Strip the `code` from the URL after exchange so it is
  never in history, in Workbox cache keys, or in a shared link.
- The `/auth/v1/*` rewrite, if used, must be registered as `NetworkOnly` in the SW (or left unrouted), never
  served from cache. The Netlify `/* /index.html 200` catch-all must come after it, or it would swallow the
  auth routes (see also docs/07 rewrite test).
- If Supabase is called directly (no rewrite), requests go to the Supabase origin. The SW must not
  intercept cross-origin requests with a caching route; leave them unrouted.
- Auth state must not make the core flow depend on the network: the app works offline without an account.
  Offline with a stored session, show the user as signed in from local state; token refresh simply waits
  until online.
- Test (Playwright, mobile profiles): with the SW active and a stale shell, a navigation to the callback route
  with a fake `code` hits the network handler and the app, and `caches` contain no `/auth` entries.

Installed PWA on iOS *(from memory, not verified on a device; QA/real-phone check needed)*:
- The home-screen app has **storage separate from Safari** (see iOS caveats). A session created in
  Safari (localStorage / cookies) is **not visible** in the installed app: the user signs in again there.
  Tell users in the UI copy ("Sign in again in the installed app"); accounts are optional, so nothing breaks.
- supabase-js keeps the session in `localStorage` by default. iOS can clear script-writable storage
  for an unused site; for installed apps the policy differs *(verify; WebKit storage policy post in Sources)*.
  Treat the session as disposable: the user may need to sign in again, and no core feature depends on it.
- **Google OAuth inside a standalone iOS PWA:** known behaviour (memory): the sign-in redirect leaves the app
  window to the system browser or an in-app sheet and the return to the standalone app is unreliable (the
  callback may open in Safari instead of the installed app, where the session lands in the wrong storage).
  Also Google blocks OAuth in embedded webviews (`disallowed_useragent`). **Unverified for our setup.**
  Plan: test on a real iPhone (installed app, iOS 16.4+ and latest), and if it fails, show a hint
  "Open in Safari to sign in with Google" and keep email + password working inside the app (it has no redirect).
- Android installed PWAs (WebAPK) normally return OAuth redirects to the app when the URL is in scope
  *(memory; verify on a Pixel)*. Keep the auth callback route inside `scope: "/"`.
- The manifest `scope` and `start_url` must cover the callback route, or Android opens it in a browser tab.
- `/agents` is in the same scope and uses the same session; the SW treats `/agents` HTML like any
  navigation (precached shell), while its API calls (`/api/agents/*`) stay NetworkOnly.

## iOS-specific caveats

- No install prompt API, no `share_target`, no `file_handlers`: provide the manual hint.
- Memory per tab is tighter, so keep the mobile file-size soft limits (02).
- An installed PWA has its own storage, separate from Safari's. Data loaded in Safari does not
  appear in the home-screen app, and neither does a Supabase login session (see "Supabase Auth on public pages").
- EU: Apple reversed its plan to remove home-screen web apps in iOS 17.4, so they still work.
- Test on real iPhones (Safari + installed) in addition to Playwright WebKit emulation (09).

## Quality checks

- Chrome DevTools → Application → Manifest shows "Installability" errors.
- Lighthouse 12+ **no longer has a PWA category**. Check installability with DevTools and with
  Playwright tests that load `manifest.webmanifest` and assert the required fields and icon
  sizes (09).

## Decisions

- Manifest as above (192/512/maskable icons, screenshots, standalone, Android share_target).
- vite-plugin-pwa with precached app shell and DuckDB-WASM, so the app is fully offline for local files.
- `start_url: "/"` (D16); `lang` not set.
- One caching exception under `/api/*`: public World Bank samples (D16). Nothing else, ever.
- Auth routes (`/auth/v1/*` if rewritten, the app's callback route) are in `navigateFallbackDenylist` and never cached (D17).
- Build fails if a DuckDB `.wasm` is missing from the precache.

## Verified vs memory

- **Verified from the knowledge folder (official docs, retrieved 2026-12-10):** installability fields, no
  `beforeinstallprompt` on iOS, `lang` not implemented, SW lifecycle, "never cache `/api/*`" rule.
- **Memory (not verified here):** Workbox option names and defaults (2 MiB limit, `navigateFallbackDenylist`,
  expiration plugin), all Supabase OAuth/session behaviour, iOS standalone OAuth behaviour, iOS cache quotas.
  To be confirmed during the Phase B build and on real phones. The knowledge folder has no Supabase or Workbox note;
  meta-agent should add one if we want these verified.
- A custom Install button on Android (beforeinstallprompt) and an illustrated "Add to Home Screen"
  hint on iOS, both in EN and VI.

## Sources

- MDN, Making PWAs installable: https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Making_PWAs_installable
- MDN, Web app manifest reference: https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Manifest
- MDN, share_target: https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Manifest/Reference/share_target
- MDN, file_handlers: https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Manifest/Reference/file_handlers
- MDN, Service Worker API: https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API
- MDN, Offline and background operation: https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Offline_and_background_operation
- MDN, StorageManager.persist(): https://developer.mozilla.org/en-US/docs/Web/API/StorageManager/persist
- web.dev, PWA installation and WebAPKs: https://web.dev/learn/pwa/installation
- vite-plugin-pwa: https://vite-pwa-org.netlify.app/
- WebKit, storage policy updates: https://webkit.org/blog/14403/updates-to-storage-policy/
- iOS 17.4 EU home-screen web apps reversal (discussion): https://www.reddit.com/r/webdev/comments/1b3ykxx/apple_says_ios_174_wont_remove_home_screen_web/
- Supabase, PKCE flow (memory; see docs/11): https://supabase.com/docs/guides/auth
- Workbox, `navigateFallbackDenylist` and `maximumFileSizeToCacheInBytes` (memory; verify): https://developer.chrome.com/docs/workbox/modules/workbox-build
- Lighthouse 12 removes the PWA category: https://developer.chrome.com/blog/lighthouse-12-0
