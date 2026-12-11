// Static checks on netlify.toml (ADR 0003 path B, docs/07, docs/08 Phase B checklist items 7-10).
// Companion to knowledge/netlify-engineer/examples/03-check-netlify-toml.py, which checks the path-A layout.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildHeaderRules } from '../../scripts/gen-headers.mjs';
import { ROOT, cspOf, directives, hasPython, matches, parseToml } from './toml.ts';
import type { HeaderRule, NetlifyToml } from './toml.ts';

const text = readFileSync(path.join(ROOT, 'netlify.toml'), 'utf8');
const suite = hasPython ? describe : describe.skip; // needs python3 -I tomllib to read the file

const ORIGIN = 'https://abcdefghijklmnopqrst.supabase.co';
// The headers are not in netlify.toml any more: scripts/gen-headers.mjs writes dist/_headers from VITE_SUPABASE_URL.
const HEADERS: HeaderRule[] = buildHeaderRules(ORIGIN);
const STATIC_ROUTES = ['/samples/sales-messy-demo.csv', '/icons/192.png', '/api-not-found.json', '/zzz-unknown', '/auth/v1/token'];
const PUBLIC_ROUTES = ['/', '/index.html', '/clean', '/clean/', '/dashboard', '/dashboard/', '/kit', '/kit/', '/learn', '/learn/', '/how-it-works', '/how-it-works/', '/resources', '/resources/', '/offline.html', '/404.html', '/sw.js', '/registerSW.js', '/manifest.webmanifest', '/assets/index-abc123.js'];
const ACCOUNT_ROUTES = ['/agents', '/agents/', '/agents/jobs/1', '/agents.html', '/account', '/account/', '/account/log-in', '/account/log-in/', '/account/callback', '/account/confirm', '/account/reset', '/account.html'];
const SECRET_HINT = /(KEY|TOKEN|SECRET|PASSWORD)/i;
const IGNORED_HEADERS = new Set(['accept-ranges', 'age', 'allow', 'alt-svc', 'connection', 'content-encoding', 'content-length', 'content-range', 'date', 'location', 'server', 'set-cookie', 'trailer', 'transfer-encoding', 'upgrade']);

function cspRulesFor(_cfg: NetlifyToml, route: string) {
  return HEADERS.filter((h) => cspOf(h) !== undefined && matches(h.for, route));
}

suite('netlify.toml (path B)', () => {
  const cfg = parseToml(text);

  it('builds from dist, with Functions in netlify/functions outside the publish directory', () => {
    expect(cfg.build?.publish).toBe('dist');
    expect(cfg.functions?.directory).toBe('netlify/functions');
    expect(cfg.functions?.directory?.startsWith('dist')).toBe(false);
  });

  it('runs the build in an empty environment (env -i) with only the allowed names', () => {
    const cmd = cfg.build?.command ?? '';
    expect(cmd).toMatch(/\benv -i\b/);
    const passed = [...cmd.matchAll(/\b([A-Z][A-Z0-9_]*)=/g)].map((m) => m[1]).sort();
    expect(passed).toEqual(['CI', 'HOME', 'PATH', 'VITE_SUPABASE_PUBLISHABLE_KEY', 'VITE_SUPABASE_URL']);
    expect(cmd).toContain('node scripts/assert-clean-env.mjs');
    expect(cmd).toContain('npm run build:ci');
    // the assertion runs before anything that could read a secret
    expect(cmd.indexOf('assert-clean-env')).toBeLessThan(cmd.indexOf('build:ci'));
  });

  it('holds no secret and no VITE_ secret in any environment table', () => {
    const envs = [cfg.build?.environment ?? {}];
    for (const name of Object.keys(envs[0] ?? {})) expect(SECRET_HINT.test(name), name).toBe(false);
    expect(text).not.toMatch(/sk-ant-|github_pat_|ghp_[A-Za-z0-9]|sb_secret_|GOCSPX-|service_role/);
    expect(text).not.toMatch(/ANTHROPIC_API_KEY\s*=|SUPABASE_SERVICE_ROLE|SUPABASE_JWT_SECRET/);
  });

  it('has no deploy-preview, branch-deploy or other context block (D2)', () => {
    expect(cfg.context).toBeUndefined();
  });

  it('puts function rate limits in code, not in the toml', () => {
    expect(JSON.stringify(cfg.functions ?? {}).toLowerCase()).not.toContain('rate');
  });

  it('every route carries exactly one CSP rule', () => {
    for (const route of [...PUBLIC_ROUTES, ...ACCOUNT_ROUTES]) {
      expect(cspRulesFor(cfg, route).map((r) => r.for), route).toHaveLength(1);
    }
  });

  it('public routes and /assets/* keep connect-src \'self\'; account and agents add only the Supabase origin', () => {
    for (const route of PUBLIC_ROUTES) {
      const rule = cspRulesFor(cfg, route)[0];
      expect(directives(cspOf(rule!)!)['connect-src'], route).toBe("'self'");
    }
    for (const route of ACCOUNT_ROUTES) {
      const rule = cspRulesFor(cfg, route)[0];
      expect(directives(cspOf(rule!)!)['connect-src'], route).toBe(`'self' ${ORIGIN}`);
    }
  });

  it('every CSP carries the base policy (docs/08 checklist item 7) and nothing weaker', () => {
    const want: Record<string, string> = {
      'default-src': "'self'",
      'script-src': "'self' 'wasm-unsafe-eval'",
      'worker-src': "'self' blob:",
      'img-src': "'self' data: blob:",
      'style-src': "'self' 'unsafe-inline'",
      'font-src': "'self'",
      'object-src': "'none'",
      'base-uri': "'self'",
      'form-action': "'self'",
      'frame-ancestors': "'none'",
    };
    const csps = HEADERS.filter((h) => cspOf(h) !== undefined);
    expect(csps.length).toBeGreaterThan(10);
    for (const rule of csps) {
      const d = directives(cspOf(rule)!);
      for (const [k, v] of Object.entries(want)) expect(d[k], `${rule.for} ${k}`).toBe(v);
      expect(d['upgrade-insecure-requests'], rule.for).toBe('');
      expect(cspOf(rule), rule.for).not.toMatch(/[*]|unsafe-eval'(?<!wasm-unsafe-eval')|script-src[^;]*data:/);
    }
  });

  it('the baseline /* rule sets HSTS, nosniff, X-Frame-Options, Referrer-Policy and Permissions-Policy, and no other rule repeats them', () => {
    const baseline = HEADERS.find((h) => h.for === '/*')!;
    const names = Object.keys(baseline.values).map((k) => k.toLowerCase()).sort();
    expect(names).toEqual(['permissions-policy', 'referrer-policy', 'strict-transport-security', 'x-content-type-options', 'x-frame-options']);
    for (const h of HEADERS.filter((r) => r !== baseline)) for (const k of Object.keys(h.values)) expect(names.includes(k.toLowerCase()), `${h.for} ${k}`).toBe(false);
    // every route, CSP or not (offline page, samples, icons, 404, unknown path), gets the baseline
    for (const route of [...PUBLIC_ROUTES, ...ACCOUNT_ROUTES, ...STATIC_ROUTES]) expect(matches(baseline.for, route), route).toBe(true);
  });

  it('static files with no script (/samples, /icons, JSON 404, unknown paths) set no CSP and just take the baseline', () => {
    for (const route of STATIC_ROUTES) expect(cspRulesFor(cfg, route), route).toHaveLength(0);
  });

  it('Trusted Types is required on the agents console only (review L7)', () => {
    for (const rule of HEADERS.filter((h) => cspOf(h) !== undefined)) {
      expect(/require-trusted-types-for/.test(cspOf(rule)!), rule.for).toBe(rule.for === '/agents*');
    }
  });

  it('has no [[headers]] table in the toml: the generated _headers is the only header source', () => {
    expect(cfg.headers).toBeUndefined();
    expect(text).not.toMatch(/^\[\[headers\]\]/m);
  });

  it('the toml holds no Supabase origin and no placeholder; only the account and agents CSPs name one', () => {
    expect(text).not.toMatch(/PROJECT-REF|\.supabase\.co/);
    for (const h of HEADERS) {
      const csp = cspOf(h);
      if (csp === undefined) continue;
      expect(/supabase\.co/.test(csp), h.for).toBe(['/agents*', '/account*'].includes(h.for));
    }
  });

  it('uses no header Netlify ignores, and caches assets, sw.js and the manifest correctly', () => {
    for (const h of HEADERS) for (const k of Object.keys(h.values)) expect(IGNORED_HEADERS.has(k.toLowerCase()), `${h.for} ${k}`).toBe(false);
    const by = (p: string) => Object.fromEntries(Object.entries(HEADERS.find((h) => h.for === p)?.values ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
    expect(by('/assets/*')['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(by('/sw.js')['cache-control']).toBe('no-cache');
    expect(by('/registerSW.js')['cache-control']).toBe('no-cache');
    expect(by('/manifest.webmanifest')['content-type']).toBe('application/manifest+json');
    for (const p of ['/account*', '/agents*']) expect(by(p)['cache-control'], p).toBe('no-store');
  });

  describe('redirects', () => {
    const reds = cfg.redirects ?? [];
    const idx = (from: string) => reds.findIndex((r) => r.from === from);

    it('has the always-on /rest/* 404 guard, forced, local, and no other /rest/ rule', () => {
      const g = reds[idx('/rest/*')];
      expect(g).toMatchObject({ status: 404, force: true });
      expect(g?.to.startsWith('/')).toBe(true);
      expect(reds.filter((r) => r.from.includes('/rest/'))).toHaveLength(1);
    });

    it('proxies nothing: every target is local (path B has no auth rewrite, no :splat)', () => {
      for (const r of reds) {
        expect(r.to.startsWith('/'), `${r.from} -> ${r.to}`).toBe(true);
        expect(r.to.includes(':splat')).toBe(false);
      }
    });

    it('keeps the contract order: guards, /agents, /account, public routes', () => {
      const order = ['/auth/v1/*', '/rest/*', '/agents', '/agents/*', '/account', '/account/*', '/clean'].map(idx);
      expect(order.every((i) => i >= 0)).toBe(true);
      expect([...order].sort((a, b) => a - b)).toEqual(order);
    });

    it('forces every 404 guard, and routes /agents and /account to their own entries', () => {
      for (const from of ['/auth/v1/*', '/rest/*']) expect(reds[idx(from)]).toMatchObject({ status: 404, force: true });
      expect(reds[idx('/agents')]).toMatchObject({ to: '/agents.html', status: 200 });
      expect(reds[idx('/agents/*')]).toMatchObject({ to: '/agents.html', status: 200 });
      expect(reds[idx('/account')]).toMatchObject({ to: '/account.html', status: 200 });
      expect(reds[idx('/account/*')]).toMatchObject({ to: '/account.html', status: 200 });
    });

    it('has no redirect that touches /api/* (unknown API paths are answered by the api-fallback Function)', () => {
      expect(reds.filter((r) => r.from.startsWith('/api') || r.to.startsWith('/api/'))).toEqual([]);
    });

    it('has no /* catch-all (an HTML answer on an unlisted path would carry no CSP)', () => {
      expect(reds.some((r) => r.from === '/*')).toBe(false);
    });

    it('rewrites every public client route listed in the router to index.html', () => {
      const router = readFileSync(path.join(ROOT, 'src/app/router.tsx'), 'utf8');
      const top = [...router.matchAll(/^\s{2}\{ path: '([a-z-]+)', lazy/gm)].map((m) => `/${m[1]}`);
      expect(top.length).toBeGreaterThan(4);
      for (const route of top) expect(reds[idx(route)], route).toMatchObject({ to: '/index.html', status: 200 });
    });
  });
});

describe('HTML entries', () => {
  it('carry no <meta> CSP (it would be a second policy)', () => {
    for (const f of ['index.html', 'agents.html', 'public/404.html']) {
      expect(readFileSync(path.join(ROOT, f), 'utf8'), f).not.toMatch(/http-equiv\s*=\s*["']?Content-Security-Policy/i);
    }
  });
  it('the static 404 page has no script', () => {
    expect(readFileSync(path.join(ROOT, 'public/404.html'), 'utf8')).not.toMatch(/<script|\son[a-z]+=/i);
  });
});

describe('the build command', () => {
  it('generates dist/_headers (npm run build) and verifies it against VITE_SUPABASE_URL as the last step', () => {
    const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as { scripts: Record<string, string> };
    expect(pkg.scripts.build).toMatch(/vite build && node scripts\/gen-headers\.mjs$/);
    expect(text).toContain('node scripts/gen-headers.mjs --verify --require-supabase');
  });
  it('pins the three security-sensitive SDKs exactly (review M3)', () => {
    const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as { dependencies: Record<string, string> };
    for (const name of ['@anthropic-ai/sdk', '@supabase/supabase-js', 'jose']) expect(pkg.dependencies[name], name).toMatch(/^\d+\.\d+\.\d+$/);
  });
});
