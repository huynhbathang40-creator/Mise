import { describe, expect, it } from 'vitest';
import {
  isDenylistedNavigation,
  isPrecacheable,
  isPublicNavigation,
  isWorldBankRequest,
  PUBLIC_ROUTES,
} from '../../../src/sw/routes.ts';
import { pwaOptions } from '../../../src/sw/pwa-options.ts';

const ORIGIN = 'https://mise.example';
const wb = (path: string, method = 'GET', origin = ORIGIN, auth = false) =>
  isWorldBankRequest(new URL(path, origin), method, ORIGIN, auth);

describe('World Bank runtime cache scope (D16)', () => {
  it('matches only same-origin GET /api/worldbank', () => {
    expect(wb('/api/worldbank')).toBe(true);
    expect(wb('/api/worldbank?dataset=gdp&country=VN')).toBe(true);
    expect(wb('/api/worldbank/gdp')).toBe(true);
  });
  it('rejects every other /api/* path, lookalikes, methods, origins and credentialed requests', () => {
    for (const p of ['/api/insights', '/api/agents/chat', '/api/agents-list', '/api/worldbank-evil', '/api/worldbankx', '/api/', '/api', '/auth/v1/token', '/account/callback?code=x', '/worldbank'])
      expect(wb(p), p).toBe(false);
    expect(wb('/api/worldbank', 'POST')).toBe(false);
    expect(wb('/api/worldbank', 'HEAD')).toBe(false);
    expect(wb('/api/worldbank', 'GET', 'https://evil.example')).toBe(false);
    expect(wb('/api/worldbank', 'GET', ORIGIN, true)).toBe(false);
  });
});

describe('navigation fallback', () => {
  it('answers each public route (and trailing slash) with the shell', () => {
    for (const r of PUBLIC_ROUTES) expect(isPublicNavigation(r), r).toBe(true);
    expect(isPublicNavigation('/clean/')).toBe(true);
  });
  it('never answers api, auth, account or agents navigations', () => {
    for (const p of ['/api/worldbank', '/api/insights', '/auth/v1/verify', '/rest/v1/profiles', '/account', '/account/callback', '/account/confirm', '/account/reset', '/account/anything/new', '/agents', '/agents/jobs'])
      expect(isDenylistedNavigation(p) && !isPublicNavigation(p), p).toBe(true);
  });
  it('does not match lookalike prefixes or unknown paths', () => {
    expect(isDenylistedNavigation('/accounting')).toBe(false);
    expect(isDenylistedNavigation('/agentsmith')).toBe(false);
    expect(isPublicNavigation('/accounting')).toBe(false);
    expect(isPublicNavigation('/nope')).toBe(false);
  });
});

describe('precache filter', () => {
  it('keeps the shell, assets, offline page, icons, samples and the eh DuckDB bundle', () => {
    for (const u of ['index.html', 'offline.html', 'assets/main-abc.js', 'assets/x.css', 'icons/192.png', 'samples/sales-messy-demo.csv', 'assets/duckdb-eh-abc.wasm', 'assets/duckdb-browser-eh.worker-abc.js'])
      expect(isPrecacheable(u), u).toBe(true);
  });
  it('drops account/agents pages, API-ish paths, 404 and the mvp/coi fallback bundles', () => {
    for (const u of ['account.html', 'agents.html', '404.html', 'api/worldbank', 'auth/v1/x', 'rest/v1/profiles', 'account/callback', 'agents/x', 'assets/duckdb-mvp-abc.wasm', 'assets/duckdb-browser-mvp.worker-abc.js', 'assets/duckdb-coi-abc.wasm'])
      expect(isPrecacheable(u), u).toBe(false);
  });
  it('is wired into the plugin options', () => {
    const t = pwaOptions?.injectManifest?.manifestTransforms?.[0];
    const out = t?.([{ url: 'agents.html', revision: 'a', size: 1 }, { url: 'index.html', revision: 'b', size: 1 }]);
    expect(out && 'then' in out ? null : out?.manifest.map((e) => e.url)).toEqual(['index.html']);
  });
});

describe('manifest options', () => {
  const m = pwaOptions?.manifest;
  it('is installable and matches D16', () => {
    expect(pwaOptions?.strategies).toBe('injectManifest');
    expect(pwaOptions?.registerType).toBe('prompt');
    if (!m) throw new Error('manifest missing');
    expect(m.start_url).toBe('/');
    expect(m.id).toBe('/');
    expect(m.scope).toBe('/');
    expect(m.display).toBe('standalone');
    expect(m.theme_color).toBe('#1f6f5c');
    const sizes = (m.icons ?? []).map((i) => `${i.sizes}${i.purpose ?? ''}`);
    expect(sizes).toEqual(['192x192', '512x512', '512x512maskable']);
  });
  it('allows the DuckDB wasm size', () => {
    expect(pwaOptions?.injectManifest?.maximumFileSizeToCacheInBytes).toBeGreaterThan(40 * 1024 * 1024);
  });
});
