// Test helper (not a test file): a small stand-in for how Netlify serves a site from netlify.toml, so that
// scripts/check-headers.sh can be run (and broken on purpose) without a deploy. It models only what the checks depend on:
// first-match redirects (200 rewrite, 404 with the target's body, `force`), real files, and header rules matched on the
// request path with same-name values joined by ", " (docs/07, Netlify custom headers). Whether real Netlify matches
// header rules on the request path or the rewritten file is [U]: the first deploy answers it.
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { matches } from './toml.ts';
import fallback, { config as fallbackConfig } from '../../netlify/functions/api-fallback.mts';
import type { NetlifyToml } from './toml.ts';

export const SITE_FILES: Record<string, { type: string; body: string }> = {
  '/index.html': { type: 'text/html; charset=utf-8', body: '<!doctype html><script type="module" src="/assets/index-abc123.js"></script>' },
  '/agents.html': { type: 'text/html; charset=utf-8', body: '<!doctype html><title>agents</title>' },
  '/account.html': { type: 'text/html; charset=utf-8', body: '<!doctype html><title>account</title>' },
  '/offline.html': { type: 'text/html; charset=utf-8', body: '<!doctype html><title>offline</title>' },
  '/samples/sales-messy-demo.csv': { type: 'text/csv', body: 'a,b\n1,2\n' },
  '/icons/192.png': { type: 'image/png', body: 'x' },
  '/404.html': { type: 'text/html; charset=utf-8', body: '<!doctype html><title>404</title>' },
  '/api-not-found.json': { type: 'application/json', body: '{"error":"not_found"}' },
  '/assets/index-abc123.js': { type: 'text/javascript', body: 'export {}' },
  '/sw.js': { type: 'text/javascript', body: '' },
  '/registerSW.js': { type: 'text/javascript', body: '' },
  '/manifest.webmanifest': { type: 'application/manifest+json', body: '{}' },
};

export async function startSite(cfg: NetlifyToml, files = SITE_FILES): Promise<{ url: string; stop(): Promise<void> }> {
  const server: Server = createServer((req, res) => {
    const reqPath = new URL(req.url ?? '/', 'http://x').pathname;
    // Functions: Mise's real Functions answer on their paths (a JSON 401/405 stand-in, never HTML); the fallback Function answers
    // every other /api/* path with its real response (JSON 404 + nosniff + no-store). No netlify.toml header applies to either.
    if (reqPath === '/api' || reqPath.startsWith('/api/')) {
      req.resume();
      const excluded = (fallbackConfig.excludedPath as string[]).some((p) => matches(p, reqPath));
      if (excluded) {
        res.writeHead(401, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
        res.end('{"error":"unauthorized"}');
        return;
      }
      void fallback().then(async (r) => {
        res.writeHead(r.status, Object.fromEntries(r.headers));
        res.end(req.method === 'HEAD' ? undefined : await r.text());
      });
      return;
    }
    const direct = reqPath === '/' ? '/index.html' : reqPath;
    let status = 200;
    let file = files[direct];
    for (const r of cfg.redirects ?? []) {
      if (!matches(r.from, reqPath)) continue;
      if (file !== undefined && r.force !== true) break; // a real file wins over a non-forced rule
      file = files[r.to];
      status = r.status ?? 301;
      break;
    }
    if (file === undefined) {
      file = files['/404.html'];
      status = 404;
    }
    const headers: Record<string, string> = { 'content-type': file?.type ?? 'text/plain' };
    for (const rule of cfg.headers ?? []) {
      if (!matches(rule.for, reqPath)) continue;
      for (const [name, value] of Object.entries(rule.values)) {
        const k = name.toLowerCase();
        headers[k] = headers[k] === undefined || k === 'content-type' ? value : `${headers[k]}, ${value}`;
      }
    }
    req.resume();
    res.writeHead(status, headers);
    res.end(req.method === 'HEAD' ? undefined : file?.body ?? '');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    stop: () => new Promise<void>((r) => server.close(() => r())),
  };
}
