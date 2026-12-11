// Enforce docs/module-boundaries.md (ADR 0001) with the TypeScript compiler API (imports) plus a scan for
// network calls. Run: node knowledge/software-architect/examples/01-check-boundaries.mjs [root]   (exit 1 on violations)
// TypeScript 7 (the native port, used for type-checking) has no JS compiler API: require('typescript')
// exports only version strings. The 5.x API is installed under the alias typescript-api for tools.
import ts from 'typescript-api';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const NET = /\b(fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon)\s*\(|new\s+(XMLHttpRequest|WebSocket|EventSource)\b/;
const walk = (d) => readdirSync(d).flatMap((f) => { const p = path.join(d, f); return statSync(p).isDirectory() ? walk(p) : /\.(m?ts|tsx)$/.test(f) ? [p] : []; });

const CLOCK = /\bDate\.now\s*\(|\bnew\s+Date\s*\(\s*\)|\bMath\.random\s*\(|\brandomUUID\s*\(/;
const isPkg = (d) => !d.startsWith('src/') && !d.startsWith('netlify/') && !d.startsWith('.');
const under = (d, ...areas) => areas.some((a) => d === a || d.startsWith(a + '/'));
// Normalise a resolved import to its file path without extension, e.g. src/app/api/auth
const noExt = (d) => d.replace(/\.(m?[jt]sx?)$/, '');

export function check(root) {
  const v = [];
  for (const file of walk(root)) {
    const rel = path.relative(root, file).split(path.sep).join('/');
    const text = readFileSync(file, 'utf8');
    const code = text.replace(/\/\/.*$/gm, '');
    const imports = ts.preProcessFile(text, true, true).importedFiles.map((i) => i.fileName);
    const target = (spec) => spec.startsWith('.') ? noExt(path.relative(root, path.resolve(path.dirname(file), spec)).split(path.sep).join('/')) : spec;
    const typeOnly = new Set([...text.matchAll(/import\s+type\s[^;]*?from\s*['"]([^'"]+)['"]/g)].map((m) => target(m[1])));
    const deps = imports.map(target);
    const runtime = deps.filter((d) => !typeOnly.has(d));
    const area = rel.split('/').slice(0, 2).join('/');
    const net = NET.test(code);
    const bad = (why) => v.push(`${rel}: ${why}`);
    const forbid = (list, why) => list.forEach((d) => bad(`${why} ${d}`));

    // Only src/agents/ may import src/agents (no public route pulls in console code; ADR 0003).
    if (area !== 'src/agents') forbid(deps.filter((d) => under(d, 'src/agents')), `${area} imports console code`);
    // Only src/app/api/auth.ts may import supabase-js (ADR 0001).
    if (noExt(rel) !== 'src/app/api/auth') forbid(deps.filter((d) => d.startsWith('@supabase/')), 'supabase-js outside src/app/api/auth.ts:');

    if (area === 'src/contracts') {
      forbid(deps.filter((d) => !under(d, 'src/contracts') && d !== 'zod'), 'contracts imports');
      if (net) bad('network call in contracts');
    }
    if (area === 'src/engine') {
      forbid(deps.filter((d) => d === 'react' || d.startsWith('react-') || under(d, 'src/app', 'src/ui', 'src/agents')), 'engine imports');
      if (net) bad('network call in the engine (user data lives here)');
    }
    if (area === 'src/gen') {
      forbid(deps.filter((d) => !under(d, 'src/gen', 'src/contracts')), 'gen imports');
      if (net) bad('network call in gen');
      if (CLOCK.test(code)) bad('clock or randomness in gen (emitters must be deterministic)');
    }
    if (area === 'src/insights') {
      forbid(deps.filter((d) => under(d, 'src/app')), 'src/insights imports');
      forbid(runtime.filter((d) => under(d, 'src/engine')), 'src/insights imports engine runtime code');
      if (net) bad('network call in src/insights');
    }
    if (area === 'src/charts') {
      forbid(deps.filter((d) => under(d, 'src/app')), 'src/charts imports');
      if (net) bad('network call in src/charts');
    }
    if (area === 'src/ui') {
      forbid(deps.filter((d) => under(d, 'src/app', 'src/engine', 'src/agents')), 'ui imports');
      if (net) bad('network call in src/ui');
    }
    if (area === 'src/app') {
      if (net && !rel.startsWith('src/app/api/')) bad('network call outside src/app/api/');
      for (const m of text.matchAll(/fetch\(\s*['"`]([^'"`]+)/g)) if (!m[1].startsWith('/api/')) bad(`fetch to non-/api/ URL ${m[1]}`);
    }
    if (area === 'src/agents') {
      forbid(deps.filter((d) => under(d, 'src/engine', 'src/insights') ||
        (under(d, 'src/app') && !['src/app/api/agents', 'src/app/api/auth'].includes(d))), 'agents imports');
      if (net) bad('network call in src/agents (use src/app/api/agents.ts)');
    }
    if (rel.startsWith('netlify/functions/')) forbid(deps.filter((d) => d.startsWith('src/') && !under(d, 'src/contracts')), 'Function imports browser code');
  }
  return v;
}

const here = path.dirname(fileURLToPath(import.meta.url));
if (process.argv[2]) { const v = check(process.argv[2]); console.log(v.join('\n') || 'OK'); process.exit(v.length ? 1 : 0); }
assert.deepEqual(check(path.join(here, 'fixtures/good')), []);
const bad = check(path.join(here, 'fixtures/bad'));
for (const want of ['engine imports react', 'engine imports src/app/toast', 'network call in the engine',
  'src/app/Upload.tsx: network call outside src/app/api/', 'fetch to non-/api/ URL https://api.anthropic.com',
  'src/insights imports src/app/Upload', 'network call in src/insights', 'Function imports browser code src/engine/profile',
  // ADR 0001 additions
  'contracts imports src/engine/types', 'src/gen/sql/emit.ts: gen imports @duckdb/duckdb-wasm', 'gen imports src/app/store',
  'clock or randomness in gen', 'ui imports src/app/store', 'src/insights imports engine runtime code src/engine/profile',
  'src/app/Login.tsx: supabase-js outside src/app/api/auth.ts: @supabase/supabase-js',
  'src/app/routes.tsx: src/app imports console code src/agents/Console', 'agents imports src/engine/profile',
  'agents imports src/app/store'])
  assert.ok(bad.some((x) => x.includes(want)), `missed: ${want}\n${bad.join('\n')}`);
console.log(`PASS: good tree clean; bad tree has ${bad.length} violations, all expected`);
