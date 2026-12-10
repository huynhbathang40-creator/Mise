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
  "start_url": "/?source=pwa",
  "scope": "/",
  "display": "standalone",
  "display_override": ["window-controls-overlay", "standalone"],
  "background_color": "#ffffff",
  "theme_color": "#1f6f5c",
  "lang": "en",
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
- Use the same icon set for a Vietnamese UI. Change the language in the app, not the manifest (or
  add a localized manifest later).

## Service worker (offline strategy)

Use **vite-plugin-pwa** (Workbox) with `registerType: 'prompt'`:

| Resource | Strategy |
|---|---|
| App shell (HTML, JS, CSS, fonts, icons) | Precache (revisioned at build) |
| DuckDB-WASM `.wasm` + worker files (self-hosted, several MB) | Precache **or** CacheFirst with a version in the URL. Must be available offline, because the core feature works without network. |
| ECharts, SheetJS chunks | Precache (they are part of the build) |
| `/api/insights` | NetworkOnly. Offline means template insights. |
| World Bank samples (via `/api/worldbank`) | StaleWhileRevalidate, max 20 entries |
| `/api/agents/*` | NetworkOnly, never cached |

- Show an "Update available, reload" toast when a new SW is waiting (`registerType: 'prompt'`)
  so a user mid-cleaning never loses state.
- Persist recipes and dashboards in **IndexedDB**. Call `navigator.storage.persist()` after first
  install to reduce eviction risk. Keep a big working dataset in **OPFS** if we keep it across sessions.
- Storage caveat: Safari can evict script-writable storage for sites not used for a while, but
  home-screen web apps are treated as separate apps *(verify the current WebKit policy)*.
  Recipes are small and can be exported as `.mise.json`, so tell users to export important
  recipes.

## iOS-specific caveats

- No install prompt API, no `share_target`, no `file_handlers`: provide the manual hint.
- Memory per tab is tighter, so keep the mobile file-size soft limits (02).
- An installed PWA has its own storage, separate from Safari's. Data loaded in Safari does not
  appear in the home-screen app.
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
- Lighthouse 12 removes the PWA category: https://developer.chrome.com/blog/lighthouse-12-0
