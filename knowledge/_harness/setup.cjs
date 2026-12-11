// One-time setup of the knowledge harness from a fresh clone. Installs nothing globally.
// Usage (from the repo root): node knowledge/_harness/setup.cjs
//   1. npm ci in knowledge/_harness (exact versions from package-lock.json, incl. picomatch, zod, duckdb-wasm)
//   2. Playwright's Chromium (downloaded into Playwright's own cache, not a system package)
//   3. Python packages from requirements.txt into knowledge/_harness/.pydeps (pip --target)
//   4. the knowledge/node_modules -> _harness/node_modules symlink (run-all.cjs also creates it)
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const here = __dirname;
const run = (cmd, args, opts = {}) => {
  console.log(`$ ${cmd} ${args.join(' ')}`);
  const r = spawnSync(cmd, args, { stdio: 'inherit', cwd: here, ...opts });
  if (r.status !== 0) { console.error(`failed: ${cmd} ${args.join(' ')}`); process.exit(r.status ?? 1); }
};
run('npm', ['ci']);
run('npx', ['playwright', 'install', 'chromium']);
run('python3', ['-m', 'pip', 'install', '--quiet', '--target', path.join(here, '.pydeps'), '-r', path.join(here, 'requirements.txt')]);
const link = path.join(here, '..', 'node_modules');
try { fs.lstatSync(link); } catch { fs.symlinkSync('_harness/node_modules', link, 'dir'); }
console.log('Harness ready. Run: node knowledge/_harness/run-all.cjs');
