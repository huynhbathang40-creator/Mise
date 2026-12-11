#!/usr/bin/env node
// Writes dist/_headers: every response header Netlify adds to the files it serves (ADR 0003 path B, docs/07).
// Owner: netlify-engineer. This replaces the `[[headers]]` tables that used to sit in netlify.toml, because the Supabase
// origin that the account and agents pages need in `connect-src` is the owner's project URL, and a toml file cannot read
// environment variables. The origin now comes from VITE_SUPABASE_URL at build time: the owner commits nothing.
//
//   node scripts/gen-headers.mjs [--out dist/_headers] [--require-supabase]    write the file
//   node scripts/gen-headers.mjs --verify [--require-supabase] [dist/_headers]  check a written file against the env
//
// Rules of the design (the tests in tests/build enforce them):
//   * EXACTLY ONE Content-Security-Policy per route: the CSP rules below never overlap. The baseline rule `/*` sets only
//     headers that no other rule sets, so nothing is ever comma-joined.
//   * `connect-src 'self'` on every public route and on /assets/*; the Supabase origin only on /account* and /agents*.
//   * Public pages are `/x*` rules too, so `/clean/` is covered by the same single rule.
//   * `/agents*` and `/account*` are one rule each: they match the bare path, the `.html` entry and everything below, so
//     no route depends on whether `/x/*` also matches `/x` (security review M2).
// Headers apply to files Netlify serves, never to Function responses (each Function sets its own).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ORIGIN_RE = /^https:\/\/[a-z0-9]{20}\.supabase\.co$/;

const BASE_CSP = {
  'default-src': "'self'",
  'script-src': "'self' 'wasm-unsafe-eval'",
  'worker-src': "'self' blob:",
  'connect-src': "'self'",
  'manifest-src': "'self'",
  'img-src': "'self' data: blob:",
  'style-src': "'self' 'unsafe-inline'",
  'font-src': "'self'",
  'object-src': "'none'",
  'base-uri': "'self'",
  'form-action': "'self'",
  'frame-ancestors': "'none'",
  'upgrade-insecure-requests': '',
};

/** Builds one CSP string. `connect` is the full connect-src value; `extra` adds directives (e.g. Trusted Types). */
export function csp(connect = "'self'", extra = {}) {
  const d = { ...BASE_CSP, 'connect-src': connect, ...extra };
  return Object.entries(d)
    .map(([k, v]) => (v === '' ? k : `${k} ${v}`))
    .join('; ');
}

// Set on every response by the `/*` rule, and by no other rule.
const BASELINE = {
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
};

/**
 * Header rules as `{ for, values }`, in file order. `origin` is `https://<ref>.supabase.co`, or undefined (local builds):
 * then the account and agents pages get `connect-src 'self'` and cannot reach Supabase (safe, just not useful).
 * Trusted Types (security review L7) is on /agents* only: the console renders model and proposal text and holds the
 * owner's token. `trusted-types` with no policy names forbids creating any policy, so every string-to-script sink throws.
 */
export function buildHeaderRules(origin) {
  if (origin !== undefined && !ORIGIN_RE.test(origin)) throw new Error('VITE_SUPABASE_URL must look like https://<20-character ref>.supabase.co');
  const publicCsp = csp("'self'");
  const accountConnect = origin === undefined ? "'self'" : `'self' ${origin}`;
  const rules = [{ for: '/*', values: { ...BASELINE } }];
  // PUBLIC: connect-src 'self'
  // One rule per page, written as `/x*` so it matches `/x`, `/x/` and `/x.html` alike: whether Netlify treats the trailing-slash
  // form as the same path is not documented, and a separate `/x/` rule could then give two CSPs (review R1).
  for (const p of ['/', '/index.html', '/clean*', '/dashboard*', '/kit*', '/learn*', '/how-it-works*', '/resources*', '/offline.html', '/404.html']) {
    rules.push({ for: p, values: { 'Content-Security-Policy': publicCsp } });
  }
  rules.push({ for: '/assets/*', values: { 'Content-Security-Policy': publicCsp, 'Cache-Control': 'public, max-age=31536000, immutable' } });
  rules.push({ for: '/sw.js', values: { 'Content-Security-Policy': publicCsp, 'Cache-Control': 'no-cache' } });
  rules.push({ for: '/registerSW.js', values: { 'Content-Security-Policy': publicCsp, 'Cache-Control': 'no-cache' } });
  rules.push({ for: '/manifest.webmanifest', values: { 'Content-Security-Policy': publicCsp, 'Content-Type': 'application/manifest+json', 'Cache-Control': 'no-cache' } });
  // ACCOUNT: the only pages that talk to Supabase. Their URLs carry one-time tokens, so never cache them.
  rules.push({ for: '/agents*', values: { 'Content-Security-Policy': csp(accountConnect, AGENTS_EXTRA), 'Cache-Control': 'no-store' } });
  rules.push({ for: '/account*', values: { 'Content-Security-Policy': csp(accountConnect), 'Cache-Control': 'no-store' } });
  // Static files with no script: the baseline (nosniff, HSTS, ...) from `/*` is all they need.
  rules.push({ for: '/samples/*', values: { 'Cache-Control': 'public, max-age=3600' } });
  rules.push({ for: '/icons/*', values: { 'Cache-Control': 'public, max-age=86400' } });
  rules.push({ for: '/api-not-found.json', values: { 'Cache-Control': 'no-store' } });
  rules.push({ for: '/auth/v1/*', values: { 'Cache-Control': 'no-store' } });
  return rules;
}

/** Directives added to the /agents* CSP only. Set to {} to drop Trusted Types if a build ever breaks the console. */
export const AGENTS_EXTRA = { 'require-trusted-types-for': "'script'", 'trusted-types': "'none'" };

export function renderHeaders(rules) {
  const lines = ['# Generated by scripts/gen-headers.mjs at build time. Do not edit; change the script.'];
  for (const r of rules) {
    lines.push('', r.for);
    for (const [k, v] of Object.entries(r.values)) lines.push(`  ${k}: ${v}`);
  }
  return `${lines.join('\n')}\n`;
}

/** Parses a `_headers` text back into rules (used by the tests and `--verify`). */
export function parseHeaders(text) {
  const rules = [];
  for (const raw of text.split('\n')) {
    if (raw.trim() === '' || raw.trimStart().startsWith('#')) continue;
    if (!/^\s/.test(raw)) rules.push({ for: raw.trim(), values: {} });
    else {
      const i = raw.indexOf(':');
      const rule = rules[rules.length - 1];
      if (i < 0 || rule === undefined) throw new Error(`bad _headers line: ${raw.slice(0, 40)}`);
      rule.values[raw.slice(0, i).trim()] = raw.slice(i + 1).trim();
    }
  }
  return rules;
}

/** Problems (empty = ok) with a written `_headers` text, given the origin the build was told about. */
export function verifyHeaders(text, origin) {
  const problems = [];
  const found = new Set(text.match(/https:\/\/[a-z0-9]+\.supabase\.co/g) ?? []);
  if (origin === undefined) {
    if (found.size > 0) problems.push('_headers names a Supabase origin but VITE_SUPABASE_URL is not set');
  } else {
    if (found.size !== 1 || !found.has(origin)) problems.push(`_headers must name exactly the origin from VITE_SUPABASE_URL (${origin}) and no other`);
    const accountRules = parseHeaders(text).filter((r) => r.for === '/agents*' || r.for === '/account*');
    if (accountRules.length !== 2 || !accountRules.every((r) => (r.values['Content-Security-Policy'] ?? '').includes(`connect-src 'self' ${origin};`))) {
      problems.push('/agents* and /account* must both carry the Supabase origin in connect-src');
    }
  }
  const csp = parseHeaders(text).filter((r) => r.values['Content-Security-Policy'] !== undefined);
  if (csp.length === 0) problems.push('no Content-Security-Policy rule in _headers');
  return problems;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2);
  const flag = (n) => args.includes(n);
  const valueOf = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
  const outIdx = args.indexOf('--out');
  const positional = args.find((a, i) => !a.startsWith('--') && i !== outIdx + 1);
  const origin = process.env.VITE_SUPABASE_URL || undefined;
  if (flag('--require-supabase') && origin === undefined) {
    console.error('gen-headers: VITE_SUPABASE_URL is not set (set it in Netlify, Production context)');
    process.exit(1);
  }
  if (flag('--verify')) {
    const file = positional ?? 'dist/_headers';
    const problems = existsSync(file) ? verifyHeaders(readFileSync(file, 'utf8'), origin) : [`${file} does not exist (build first)`];
    for (const p of problems) console.error(`gen-headers: ${p}`);
    if (problems.length > 0) process.exit(1);
    console.log(`gen-headers: ${file} ok`);
  } else {
    const out = valueOf('--out') ?? 'dist/_headers';
    let rules;
    try {
      rules = buildHeaderRules(origin);
    } catch (e) {
      console.error(`gen-headers: ${e.message}`);
      process.exit(1);
    }
    mkdirSync(path.dirname(out), { recursive: true });
    writeFileSync(out, renderHeaders(rules));
    console.log(`gen-headers: wrote ${out} (${rules.length} rules, ${origin === undefined ? 'no Supabase origin: account pages cannot reach Supabase' : 'Supabase origin from VITE_SUPABASE_URL'})`);
  }
}
