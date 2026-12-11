// Architect finding 3: supabase-js (accounts, optional) must not be in the first-load JS of index.html.
// Reads the Vite build manifest (dist/.vite/manifest.json); builds into a temp folder when dist/ is missing.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROOT } from './toml.ts';

interface Entry {
  file: string;
  src?: string;
  isEntry?: boolean;
  imports?: string[];
  dynamicImports?: string[];
}

function loadManifest(): { manifest: Record<string, Entry>; outDir: string; cleanup: () => void } {
  const dist = path.join(ROOT, 'dist');
  if (existsSync(path.join(dist, '.vite/manifest.json'))) {
    return { manifest: JSON.parse(readFileSync(path.join(dist, '.vite/manifest.json'), 'utf8')), outDir: dist, cleanup: () => undefined };
  }
  const outDir = mkdtempSync(path.join(tmpdir(), 'mise-manifest-'));
  execFileSync('npx', ['vite', 'build', '--outDir', outDir, '--emptyOutDir'], { cwd: ROOT, stdio: 'ignore' });
  return {
    manifest: JSON.parse(readFileSync(path.join(outDir, '.vite/manifest.json'), 'utf8')),
    outDir,
    cleanup: () => rmSync(outDir, { recursive: true, force: true }),
  };
}

/** Static imports only: dynamic imports are lazy chunks, not first-load. */
function initialChunks(manifest: Record<string, Entry>, entryKey: string): string[] {
  const seen = new Set<string>();
  const walk = (key: string) => {
    if (seen.has(key) || !manifest[key]) return;
    seen.add(key);
    for (const dep of manifest[key].imports ?? []) walk(dep);
  };
  walk(entryKey);
  return [...seen];
}

describe('initial chunks of index.html', () => {
  it('do not include supabase-js (it loads only on the account and console pages)', () => {
    const { manifest, outDir, cleanup } = loadManifest();
    try {
      const main = manifest['index.html'];
      expect(main, 'index.html is a manifest entry').toBeDefined();
      const keys = initialChunks(manifest, 'index.html');
      expect(keys.length).toBeGreaterThan(0);
      for (const k of keys) {
        const file = manifest[k]?.file ?? '';
        const text = readFileSync(path.join(outDir, file), 'utf8');
        expect(k + file, `${file} must not be supabase`).not.toMatch(/supabase/i);
        expect(text, `${file} must not bundle supabase-js`).not.toMatch(/GoTrueClient|@supabase\/|supabase-js/);
      }
    } finally {
      cleanup();
    }
  }, 300_000);
});
