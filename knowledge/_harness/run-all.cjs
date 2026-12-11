// Run every worked example in knowledge/*/examples and report PASS/FAIL per file.
// Usage (from the repo root): node knowledge/_harness/run-all.cjs [filter]
// Setup from a fresh clone (or just run `node knowledge/_harness/setup.cjs`):
//   (cd knowledge/_harness && npm ci && npx playwright install chromium)
//   python3 -m pip install --target knowledge/_harness/.pydeps -r knowledge/_harness/requirements.txt
// This script creates the knowledge/node_modules symlink itself (examples import packages such as picomatch
// and zod from knowledge/<agent>/examples, so Node must find _harness/node_modules from there) and puts
// knowledge/_harness/.pydeps on PYTHONPATH, so nothing is installed globally.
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
const harnessModules = path.join(__dirname, 'node_modules');
const pydeps = path.join(__dirname, '.pydeps');

// knowledge/node_modules -> _harness/node_modules (git-ignored, so a fresh clone does not have it).
const link = path.join(knowledge, 'node_modules');
if (!fs.existsSync(harnessModules)) {
  console.error('knowledge/_harness/node_modules is missing: run `node knowledge/_harness/setup.cjs` (or npm ci in knowledge/_harness).');
  process.exit(2);
}
try { fs.lstatSync(link); } catch { fs.symlinkSync('_harness/node_modules', link, 'dir'); console.log('created knowledge/node_modules -> _harness/node_modules'); }
if (!fs.existsSync(pydeps)) console.warn('note: knowledge/_harness/.pydeps is missing; Python examples that need duckdb will fail. Run node knowledge/_harness/setup.cjs');
const env = { ...process.env, PYTHONPATH: [pydeps, process.env.PYTHONPATH].filter(Boolean).join(path.delimiter) };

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
  const r = spawnSync(cmd[0], cmd[1], { cwd: repo, encoding: 'utf8', timeout: 180000, env });
  const ok = r.status === 0;
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${((Date.now() - t) / 1000).toFixed(1).padStart(5)}s  ${f}`);
  if (!ok) console.log((r.stdout + r.stderr).split('\n').slice(-15).map((l) => '      ' + l).join('\n'));
}
console.log(`\n${files.length - failed}/${files.length} examples passed in ${((Date.now() - t0) / 1000).toFixed(0)}s`);
process.exit(failed ? 1 : 0);
