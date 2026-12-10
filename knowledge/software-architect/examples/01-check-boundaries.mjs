// Enforce docs/module-boundaries.md with the TypeScript compiler API (imports) plus a scan for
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

export function check(root) {
  const v = [];
  for (const file of walk(root)) {
    const rel = path.relative(root, file).split(path.sep).join('/');
    const text = readFileSync(file, 'utf8');
    const imports = ts.preProcessFile(text, true, true).importedFiles.map((i) => i.fileName);
    const target = (spec) => spec.startsWith('.') ? path.relative(root, path.resolve(path.dirname(file), spec)).split(path.sep).join('/') : spec;
    const deps = imports.map(target);
    const area = rel.split('/').slice(0, rel.startsWith('src/') ? 2 : 2).join('/');
    const net = NET.test(text.replace(/\/\/.*$/gm, ''));
    const bad = (why) => v.push(`${rel}: ${why}`);
    if (area === 'src/engine') {
      deps.filter((d) => d === 'react' || d.startsWith('react-') || d.startsWith('src/app')).forEach((d) => bad(`engine imports ${d}`));
      if (net) bad('network call in the engine (user data lives here)');
    }
    if (area === 'src/insights' || area === 'src/charts') {
      deps.filter((d) => d.startsWith('src/app')).forEach((d) => bad(`${area} imports ${d}`));
      if (net) bad(`network call in ${area}`);
    }
    if (area === 'src/app') {
      if (net && !rel.startsWith('src/app/api/')) bad('network call outside src/app/api/');
      for (const m of text.matchAll(/fetch\(\s*['"`]([^'"`]+)/g)) if (!m[1].startsWith('/api/')) bad(`fetch to non-/api/ URL ${m[1]}`);
    }
    if (rel.startsWith('netlify/functions/')) deps.filter((d) => d.startsWith('src/')).forEach((d) => bad(`Function imports browser code ${d}`));
  }
  return v;
}

const here = path.dirname(fileURLToPath(import.meta.url));
if (process.argv[2]) { const v = check(process.argv[2]); console.log(v.join('\n') || 'OK'); process.exit(v.length ? 1 : 0); }
assert.deepEqual(check(path.join(here, 'fixtures/good')), []);
const bad = check(path.join(here, 'fixtures/bad'));
for (const want of ['engine imports react', 'engine imports src/app/toast', 'network call in the engine',
  'src/app/Upload.tsx: network call outside src/app/api/', 'fetch to non-/api/ URL https://api.anthropic.com',
  'src/insights imports src/app/Upload', 'network call in src/insights', 'Function imports browser code src/engine/profile'])
  assert.ok(bad.some((x) => x.includes(want)), `missed: ${want}\n${bad.join('\n')}`);
console.log(`PASS: good tree clean; bad tree has ${bad.length} violations, all expected`);
