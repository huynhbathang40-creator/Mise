---
name: pwa-installability
description: "Make Mise an installable, offline-capable PWA on iPhone and Android: manifest, icons, vite-plugin-pwa service worker, install UX."
when_to_use: "Use when touching the manifest, service worker, caching, offline behaviour, install prompts, share target or iOS meta tags."
user-invocable: false
---

# PWA installability and offline (docs/06)

- Manifest (`/manifest.webmanifest`, linked on every page): `name`, `short_name`, `id: "/"`,
  `start_url: "/"` (D16; standalone is detected with `display-mode` / `navigator.standalone`, not the URL), `scope`, `display: "standalone"`, `theme_color: "#1f6f5c"`,
  icons **192 + 512 + maskable 512**, `screenshots` (narrow + wide), `description`.
  `share_target` (Android Chromium) and `file_handlers` (desktop Chromium) are extras.
- iOS: `apple-touch-icon` 180×180 (no transparency), `viewport-fit=cover` + safe-area padding.
  iOS 16.4+ installs via Share → Add to Home Screen in any browser; **no `beforeinstallprompt`**:
  show a one-time EN/VI hint when not `navigator.standalone`.
- Android: capture `beforeinstallprompt`, show our own Install button; installs a WebAPK.
- **vite-plugin-pwa** (Workbox), `registerType: 'prompt'`, "Update available, reload" toast.
  | Resource | Strategy |
  |---|---|
  | App shell, JS/CSS, fonts, icons, ECharts, SheetJS | precache |
  | DuckDB-WASM `.wasm` + workers (self-hosted) | precache (core works offline) |
  | `/api/insights` | NetworkOnly (offline → template insights) |
  | `/api/worldbank` (GET, own origin, exact path prefix, not a broad `/api/` match) | **The only `/api/*` exception (D16):** StaleWhileRevalidate, cache `worldbank-samples-v1`, 20 entries, 7 days, status 200 only |
  | `/api/agents/*`, any other `/api/*` | NetworkOnly / unrouted, **never cached** |
  | `/auth/v1/*`, the auth callback route, `/account/*` | NetworkOnly, never cached, never a navigation fallback (D17) |
- No catch-all `/api/` runtime route. `navigateFallbackDenylist` covers `/api/`, `/auth/v1/`, the callback
  route, `/account` and `/agents`. A Playwright test asserts `caches` hold only `/api/worldbank` URLs and no
  `/auth` entries. The service worker source is on the console deny list (`src/sw/**`).
- Set `maximumFileSizeToCacheInBytes` above the DuckDB `.wasm` size (Workbox skips larger files with only a
  warning); a build check asserts every `*.wasm` is precached.
- Check: Chrome DevTools Application panel, real devices (iPhone Safari, Pixel Chrome). Lighthouse 12
  removed the PWA category, so test installability with Playwright + manual checks.
