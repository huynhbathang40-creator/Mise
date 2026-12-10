// Prove the service-worker lifecycle from MDN "Using Service Workers" on a phone profile:
// register -> install (precache) -> activate -> control after reload -> app shell works offline,
// while /api/* is never served from cache.
// Run: node knowledge/pwa-mobile-expert/examples/02-offline-shell.playwright.cjs
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium, devices } = require('playwright');

const root = path.join(__dirname, 'offline-app');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.png': 'image/png',
  '.webmanifest': 'application/manifest+json' };

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname.startsWith('/api/')) {
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    return res.end(JSON.stringify({ live: true }));
  }
  const file = path.join(root, url.pathname === '/' ? 'index.html' : url.pathname);
  if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); // localhost counts as secure
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  const context = await browser.newContext({ ...devices['Pixel 7'] });
  const page = await context.newPage();
  const out = {};
  try {
    await page.goto(base + '/');
    out.manifestHref = await page.getAttribute('link[rel=manifest]', 'href');
    // navigator.serviceWorker.ready can resolve while the worker is still 'activating',
    // so wait for the 'activated' state change before relying on it.
    out.activeState = await page.evaluate(async () => {
      const sw = (await navigator.serviceWorker.ready).active;
      if (sw.state !== 'activated') {
        await new Promise((r) => sw.addEventListener('statechange', () => sw.state === 'activated' && r()));
      }
      return sw.state;
    });
    out.controlledBeforeReload = await page.evaluate(() => !!navigator.serviceWorker.controller);
    await page.reload();
    out.controlledAfterReload = await page.evaluate(() => !!navigator.serviceWorker.controller);
    out.cacheKeys = await page.evaluate(() => caches.keys());
    out.apiOnline = await page.evaluate(() => fetch('/api/ping').then((r) => r.json()));

    await context.setOffline(true);
    await page.reload();
    out.offlineStatus = await page.textContent('#status');
    out.apiOffline = await page.evaluate(() => fetch('/api/ping').then(() => 'served', () => 'network error'));
  } finally {
    await browser.close();
    server.close();
  }
  out.pass = out.manifestHref === '/manifest.webmanifest' && out.activeState === 'activated'
    && out.controlledBeforeReload === false     // MDN: open pages are not controlled until reload
    && out.controlledAfterReload === true
    && out.cacheKeys.includes('mise-shell-v1')
    && out.apiOnline.live === true
    && out.offlineStatus === 'app shell loaded'
    && out.apiOffline === 'network error';      // /api/* was never cached
  console.log(JSON.stringify(out, null, 2));
  process.exit(out.pass ? 0 : 1);
})().catch((e) => { console.error(e); server.close(); process.exit(1); });
