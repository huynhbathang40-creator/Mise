# Service workers: lifecycle, registration, caching

Retrieved 2026-12-10.

Source: MDN, "Using Service Workers":
https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API/Using_Service_Workers
(page modified 2026-09-25)

## Basics

- A service worker acts like a proxy server between the page and the network. It runs in a
  `ServiceWorkerGlobalScope`: off the main thread, with **no DOM**.
- It needs **HTTPS**; `localhost` counts as secure for development.
- One worker controls many pages, so don't keep per-page state in globals.

## Lifecycle: first install

1. `navigator.serviceWorker.register('/sw.js', { scope: '/' })` fetches and parses the worker.
2. `install` is always the first event. Use `event.waitUntil(...)` to fill a **versioned**
   cache (`caches.open('v1')`, `cache.addAll([...])`).
3. The worker is installed, and because it is the first one it gets `activate` without waiting.
4. After activation it controls **newly opened** pages. Already-open pages stay uncontrolled
   until reloaded, unless the worker calls `clients.claim()`.

## Lifecycle: updates

- A new version installs **alongside** the old one, which keeps controlling its clients.
- The new version **waits** until every page controlled by the old one has closed. Then it
  gets `activate`, which is the place to delete old caches.
- `self.skipWaiting()` activates the new version immediately and takes over open pages.

Events: `install`, `activate`, `message`, and the functional events `fetch`, `sync`, `push`.

## Why registration fails

- The page is not in a secure context.
- The worker path is wrong: it is relative to the **origin**, e.g. `/sw.js`.
- The worker is on a different origin.
- `scope` is broader than the worker's folder allows (the default scope is the worker's own
  directory; widen it with the `Service-Worker-Allowed` header).
- Browser settings: blocked cookies, private browsing, etc.

## What this means for Mise

- vite-plugin-pwa (Workbox) generates the worker and a precache list with hashed file names,
  which gives versioned caches for free.
- Use the prompt-to-update pattern, not silent `skipWaiting`, so a refresh never happens in
  the middle of an analysis.
  Show "New version, reload" and call `skipWaiting` through a message only when the user agrees.
- **Never cache `/api/*`** (Functions: Claude, GitHub, World Bank proxy) or `/agents` API
  responses in the service worker. Only the app shell and the DuckDB-WASM bundles go in
  the precache.
- Install the DuckDB `.wasm` files with the precache (they are large: check the size budget) so
  the first offline analysis works.
- Prove the offline behaviour with Playwright: `examples/02`.
