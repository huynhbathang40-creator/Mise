// Minimal hand-written worker that mirrors what vite-plugin-pwa/Workbox generates for Mise:
// versioned precache of the app shell, cache cleanup on activate, cache-first for shell
// files, and NEVER cache /api/* (Functions must always hit the network).
const VERSION = 'mise-shell-v1';
const SHELL = ['/', '/index.html', '/app.js', '/manifest.webmanifest', '/icon-192.png', '/icon-512.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting(); // only after the user agrees
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;          // let cross-origin go to network
  if (url.pathname.startsWith('/api/')) return;              // never cache Functions
  if (event.request.method !== 'GET') return;
  event.respondWith(
    caches.match(event.request, { ignoreSearch: true }).then(
      (hit) => hit || fetch(event.request)
    )
  );
});
