// Run every worked example in knowledge/*/examples and report PASS/FAIL per file.
// Usage (from the repo root): node knowledge/_harness/run-all.cjs [filter]
// Needs: npm ci in knowledge/_harness, Playwright's Chromium, python3 with PyYAML.
// Runner per file type:
//   *.playwright.cjs           node
//   *.test.mjs                 node --test
//   *.mjs with a default export taking { db }   run-browser.cjs (DuckDB-WASM in headless Chromium)
//   other *.mjs                node
//   *.mts                      tsx
//   *.py                       python3
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const repo = path.resolve(__dirname, '../..');
const knowledge = path.join(repo, 'knowledge');
const filter = process.argv[2] ?? '';
const tsx = path.join(knowledge, 'node_modules/.bin/tsx');

const files = fs.readdirSync(knowledge).filter((d) => !d.startsWith('_') && d !== 'node_modules' && fs.existsSync(path.join(knowledge, d, 'examples')))
  .flatMap((d) => fs.readdirSync(path.join(knowledge, d, 'examples')).filter((f) => /\.(mjs|mts|cjs|py)$/.test(f)).sort()
    .map((f) => path.join('knowledge', d, 'examples', f)))
  .filter((f) => f.includes(filter));

function command(f) {
  const abs = path.join(repo, f);
  if (f.endsWith('.playwright.cjs')) return ['node', [f]];
  if (f.endsWith('.test.mjs')) return ['node', ['--test', f]];
  if (f.endsWith('.mjs')) return /export default async function\s*\(\s*\{\s*db/.test(fs.readFileSync(abs, 'utf8'))
    ? ['node', ['knowledge/_harness/run-browser.cjs', f]] : ['node', [f]];
  if (f.endsWith('.mts')) return [tsx, [f]];
  if (f.endsWith('.py')) return ['python3', [f]];
  return null;
}

let failed = 0;
const t0 = Date.now();
for (const f of files) {
  const cmd = command(f);
  if (!cmd) continue;
  const t = Date.now();
  const r = spawnSync(cmd[0], cmd[1], { cwd: repo, encoding: 'utf8', timeout: 180000 });
  const ok = r.status === 0;
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${((Date.now() - t) / 1000).toFixed(1).padStart(5)}s  ${f}`);
  if (!ok) console.log((r.stdout + r.stderr).split('\n').slice(-15).map((l) => '      ' + l).join('\n'));
}
console.log(`\n${files.length - failed}/${files.length} examples passed in ${((Date.now() - t0) / 1000).toFixed(0)}s`);
process.exit(failed ? 1 : 0);
