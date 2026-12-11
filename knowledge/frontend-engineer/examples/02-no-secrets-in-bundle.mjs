// Build a tiny Vite + React app with a fake secret in the environment and in .env, then scan
// the bundle. Run: node knowledge/frontend-engineer/examples/02-no-secrets-in-bundle.mjs
// Proves the rule in docs/vite-env-and-modes.md: only VITE_* reaches the client, values are inlined
// at build time, DEV-only code is removed, and %VITE_X% is replaced in index.html.
import { build } from 'vite';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), 'env-leak-app');
const SECRET = 'sk-ant-FAKE-0000-must-never-ship';
const out = mkdtempSync(path.join(tmpdir(), 'mise-env-'));
const envFile = path.join(root, '.env.production.local');
writeFileSync(envFile, `VITE_APP_TITLE=Mise\nGITHUB_TOKEN=github_pat_FAKE_also_never\n`);
process.env.ANTHROPIC_INSIGHTS_KEY = SECRET;           // like a Netlify env var visible to the build
process.env.OUT_DIR = out;
try {
  await build({ root, configFile: path.join(root, 'vite.config.mjs') });
  const files = [];
  const walk = (d) => readdirSync(d).forEach((f) => { const p = path.join(d, f); statSync(p).isDirectory() ? walk(p) : files.push(p); });
  walk(out);
  const all = files.map((f) => readFileSync(f, 'utf8')).join('\n');
  assert.ok(!all.includes(SECRET), 'ANTHROPIC_INSIGHTS_KEY leaked into the bundle');
  assert.ok(!all.includes('github_pat_'), 'GITHUB_TOKEN from .env leaked into the bundle');
  assert.ok(all.includes('"Mise"') || all.includes('`Mise`') || all.includes("'Mise'"), 'VITE_APP_TITLE should be inlined');
  assert.ok(readFileSync(path.join(out, 'index.html'), 'utf8').includes('<title>Mise</title>'), '%VITE_APP_TITLE% in HTML');
  assert.ok(!all.includes('dev only: tree-shaken'), 'import.meta.env.DEV branch should be removed');
  assert.ok(!/import\.meta\.env/.test(all), 'import.meta.env should be fully replaced');
  // A CI guard for the real app: fail the build if anything that looks like a key is in dist/.
  const KEY_PATTERNS = [/sk-ant-[A-Za-z0-9_-]{8,}/, /github_pat_[A-Za-z0-9_]{8,}/, /eyJhbGciOi[A-Za-z0-9_-]{20,}/];
  const hits = KEY_PATTERNS.filter((re) => re.test(all));
  assert.deepEqual(hits, []);
  console.log(`PASS: ${files.length} built files scanned; secrets absent, VITE_ value inlined, DEV code removed`);
} finally {
  rmSync(envFile, { force: true });
  rmSync(out, { recursive: true, force: true });
}
