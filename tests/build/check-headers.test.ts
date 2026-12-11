// Runs scripts/check-headers.sh against an emulation of the netlify.toml routing, then breaks the toml on purpose
// (mutation checks): each break must make the script fail.
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { startSite } from './netlify-emulator.ts';
import { buildHeaderRules } from '../../scripts/gen-headers.mjs';
import { ROOT, hasPython, parseToml } from './toml.ts';
import type { NetlifyToml } from './toml.ts';

const exec = promisify(execFile);
const REF = 'abcdefghijklmnopqrst';
const SUPA = `https://${REF}.supabase.co`;
const hasCurl = await exec('curl', ['--version']).then(() => true, () => false);
const suite = hasPython && hasCurl ? describe : describe.skip;

const original = readFileSync(path.join(ROOT, 'netlify.toml'), 'utf8');

async function run(cfg: NetlifyToml, mode = 'B') {
  const site = await startSite(cfg);
  try {
    const r = await exec('bash', [path.join(ROOT, 'scripts/check-headers.sh'), site.url, mode, SUPA], { env: { PATH: process.env.PATH ?? '' } }).then(
      (o) => ({ code: 0, out: o.stdout }),
      (e: { code?: number; stdout?: string }) => ({ code: e.code ?? 1, out: e.stdout ?? '' }),
    );
    return r;
  } finally {
    await site.stop();
  }
}
// Redirects come from netlify.toml; headers from scripts/gen-headers.mjs (what the build writes into dist/_headers).
const clone = (): NetlifyToml => ({ ...parseToml(original), headers: buildHeaderRules(SUPA) });

suite('scripts/check-headers.sh against the emulated site', () => {
  it('passes for the committed netlify.toml and the generated headers', async () => {
    const r = await run(clone());
    expect(r.out).toContain('all checks passed');
    expect(r.code).toBe(0);
  }, 60_000);

  it('fails when a route gets two CSP policies', async () => {
    const cfg = clone();
    const csp = cfg.headers!.find((h) => h.for === '/clean*')!.values;
    cfg.headers!.push({ for: '/clean*', values: { 'Content-Security-Policy': csp['Content-Security-Policy']! } });
    const r = await run(cfg);
    expect(r.code).toBe(1);
    expect(r.out).toContain('/clean');
  }, 60_000);

  it('fails when a public route can reach Supabase (connect-src widened)', async () => {
    const cfg = clone();
    const rule = cfg.headers!.find((h) => h.for === '/assets/*')!;
    rule.values['Content-Security-Policy'] = rule.values['Content-Security-Policy']!.replace("connect-src 'self'", `connect-src 'self' ${SUPA}`);
    const r = await run(cfg);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/connect-src is not/);
  }, 60_000);

  it('fails when the agents or account pages lose the Supabase origin', async () => {
    const cfg = clone();
    const rule = cfg.headers!.find((h) => h.for === '/agents*')!;
    rule.values['Content-Security-Policy'] = rule.values['Content-Security-Policy']!.replace(` ${SUPA}`, '');
    const r = await run(cfg);
    expect(r.code).toBe(1);
    expect(r.out).toContain('/agents');
  }, 60_000);

  it('fails when a route has no CSP at all', async () => {
    const cfg = clone();
    cfg.headers = cfg.headers!.filter((h) => h.for !== '/kit*');
    const r = await run(cfg);
    expect(r.code).toBe(1);
    expect(r.out).toContain('/kit: 0 CSP headers');
  }, 60_000);

  it('fails when an SPA catch-all would turn /rest/* or an unknown path into HTML 200', async () => {
    const cfg = clone();
    cfg.redirects = cfg.redirects!.filter((r) => r.from !== '/rest/*');
    cfg.redirects.push({ from: '/*', to: '/index.html', status: 200 });
    const r = await run(cfg);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/\/rest\/|unknown/);
  }, 60_000);

  it('fails when sw.js is cacheable', async () => {
    const cfg = clone();
    const rule = cfg.headers!.find((h) => h.for === '/sw.js')!;
    rule.values['Cache-Control'] = 'public, max-age=3600';
    const r = await run(cfg);
    expect(r.code).toBe(1);
    expect(r.out).toContain('sw.js is cacheable');
  }, 60_000);

  it('fails without a Supabase origin in path B', async () => {
    const r = await exec('bash', [path.join(ROOT, 'scripts/check-headers.sh'), 'http://127.0.0.1:9', 'B'], { env: { PATH: process.env.PATH ?? '' } }).then(
      () => ({ code: 0 }),
      (e: { code?: number }) => ({ code: e.code ?? 1 }),
    );
    expect(r.code).toBe(2);
  });
});
