# Interview 05: pwa-mobile-expert (Kai)

## Question

> @agent-pwa-mobile-expert What exactly makes Mise installable on an iPhone and on an Android phone? Give me the checklist, and the one mistake people make most often.

## Answer

Kai (the pwa-mobile-expert agent) read the PWA doc, Vera's security rules and his knowledge folder. His three examples all pass, including an offline test on a Pixel 7 profile. Items he marked as from memory are the Netlify headers, the Workbox settings and the iOS limits. They still need checking, as does anything on real devices or a production build. Nothing was committed.

## Android checklist (Chrome)
1. **HTTPS:** Netlify gives you this.
2. **Manifest linked on every page:**
   - The tag is `<link rel="manifest" href="/manifest.webmanifest">`.
   - It must be served as `application/manifest+json`.
3. **Manifest fields:**
   - `name: "Mise: data prep for Power BI & Tableau"`, `short_name: "Mise"`
   - `start_url`, `scope: "/"`, `id: "/"`, `display: "standalone"`
   - `theme_color: "#1f6f5c"`, `background_color: "#ffffff"`
   - No `prefer_related_applications`
4. **Icons:** the declared sizes must match the real files.
   - `192.png` and `512.png`.
   - `maskable-512.png` with `purpose: "maskable"`, logo inside the middle 80%.
   - Don't mark one file `"any maskable"`.
5. **Nicer install sheet (optional):** `description`, plus one narrow and one wide screenshot.
6. **Service worker:** not strictly required to install, but Mise needs one for offline use, through vite-plugin-pwa.
7. **Our own Install button:**
   - Catch `beforeinstallprompt` and call `prompt()` only once.
   - Hide the button after `appinstalled`.
8. **Android-only extras:** "Share to Mise" (`share_target`) needs a custom service worker (`injectManifest`).

## iPhone checklist (iOS 16.4+, Share → Add to Home Screen)
1. **The same manifest and HTTPS.** `standalone` works.
2. **Head tags:**
   - `apple-touch-icon` at 180×180, with **no transparency**, because iOS fills it with black.
   - `theme-color`.
   - `viewport-fit=cover` with safe-area padding.
3. **No install prompt exists on iOS:**
   - Show a one-time EN/VI sheet, "Tap Share, then Add to Home Screen", that can be hidden for 14 days.
   - Never show it when the app is already installed.
4. **iOS limits:**
   - No share target or file handlers, so the file picker must always work.
   - The installed app's storage is separate from Safari's.
   - Storage can be cleared, so call `navigator.storage.persist()` and offer a recipe export.
   - Memory is tight, so keep the 50 MB CSV / 10 MB XLSX limits.

## Mise-specific points
- **DuckDB in the precache:**
  - Workbox's default 2 MB limit silently leaves out the DuckDB `.wasm` file, so offline use breaks.
  - Raise the limit, and add a build check that fails if the file is missing.
- **Never cache `/api/insights` or `/api/agents/*`:**
  - Add `navigateFallbackDenylist: [/^\/api\//]` to Workbox.
  - Make sure the catch-all redirect `/* /index.html 200` doesn't swallow `/api/*`.
- **Netlify headers:**
  - `sw.js` gets `no-cache`. A cached service worker means users never get updates.
  - `/assets/*` gets the long-lived `immutable` cache.
  - One CSP per route, which also needs `worker-src`, `manifest-src` and `img-src 'self' data:`. DuckDB probably needs `'wasm-unsafe-eval'` too.
- **Updates:**
  - An "Update available, reload" message, never an automatic reload in the middle of cleaning.
  - Check for updates on launch and when the app comes back to the front.

## The most common mistake
**The manifest or its icons can't be loaded as declared.** Typical causes:
- the 512 icon is missing
- the declared `sizes` don't match the real image
- the manifest URL returns the app's `index.html` instead
- the content type is wrong

Chrome then quietly offers no install option, and nothing in the app looks broken. On iPhone, the equivalent is a missing or transparent `apple-touch-icon`.

**How to catch it:**
- **Playwright test (Pixel and iPhone profiles):**
  - Fetch the linked manifest and validate it.
  - Fetch every icon and check its status, type and real size.
  - Check that `apple-touch-icon` is 180×180 and has no transparency.
- **`curl -I` checks:**
  - The manifest returns 200 with `application/manifest+json`.
  - `sw.js` comes back `no-cache`.
  - `/` has exactly one CSP header.
- **Lighthouse can't do this:** version 12 no longer has a PWA section. Use DevTools → Application → Manifest instead.

## Checking on real phones (the deployed site, not localhost)
- **Pixel:**
  1. DevTools shows no installability errors.
  2. The Install button works.
  3. The home-screen icon isn't clipped.
  4. In airplane mode: open the app, load a CSV, clean it and download the Starter Kit. Insights should fall back to templates.
  5. After a new deploy, the update message appears.
- **iPhone:**
  1. The icon has no black corners and the app opens with no browser bars.
  2. The instruction sheet appears once.
  3. Nothing is hidden by the notch or the home bar.
  4. The same airplane-mode flow works.
  5. Files at the 10 MB XLSX and 50 MB CSV limits don't crash the tab.
  6. Saved recipes are still there after closing and reopening the app.

Kai suggests the netlify-engineer, frontend-engineer and qa-engineer pick up the headers, the PWA config and install screens, and the tests, all in parallel.

Kai has two decisions for you:
1. Should `start_url` be `"/"` or `"/?source=pwa"`? His knowledge note says `"/"`, while docs/06 and the skill say `"/?source=pwa"`. Both install fine, and Kai recommends `"/"` unless you want install analytics.
2. Is it OK for the app to cache World Bank data offline? It's public sample data, not user data, but it breaks Vera's rule that `/api/*` is never cached.
