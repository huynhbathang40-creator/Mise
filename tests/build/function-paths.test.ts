// Guards the production bug where a forced `/api/*` redirect shadowed every Function's `config.path` (404, no invocation).
// Reads every netlify/functions/*.mts `config` (no hand-kept list) and checks them against netlify.toml.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROOT, hasPython, matches, parseToml } from './toml.ts';
import type { Config } from '@netlify/functions';

const dir = path.join(ROOT, 'netlify/functions');
const files = readdirSync(dir).filter((f) => f.endsWith('.mts'));

async function configOf(file: string): Promise<Config> {
  const mod = (await import(path.join(dir, file))) as { config?: Config };
  return mod.config ?? {};
}
const pathsOf = (c: Config): string[] => (c.path === undefined ? [] : Array.isArray(c.path) ? c.path : [c.path]);
// An example request path for a pattern: `:id` -> a value, `*` -> a segment.
const sample = (p: string): string => p.replace(/:[A-Za-z]+/g, 'abc123').replace(/\*/g, 'x');

const suite = hasPython ? describe : describe.skip;

suite('Function paths vs netlify.toml', () => {
  const reds = parseToml(readFileSync(path.join(ROOT, 'netlify.toml'), 'utf8')).redirects ?? [];

  it('reads at least the eight known Functions', () => {
    expect(files.length).toBeGreaterThanOrEqual(8);
  });

  it('no forced redirect covers any Function config.path', async () => {
    const forced = reds.filter((r) => r.force === true);
    expect(forced.length).toBeGreaterThan(0);
    for (const f of files) {
      for (const p of pathsOf(await configOf(f))) {
        for (const r of forced) expect(matches(r.from, sample(p)), `${f}: ${p} is shadowed by forced ${r.from}`).toBe(false);
      }
    }
  });

  it('no redirect of any kind covers a Function path (docs do not say who wins)', async () => {
    for (const f of files) {
      for (const p of pathsOf(await configOf(f))) {
        for (const r of reds) expect(matches(r.from, sample(p)), `${f}: ${p} overlaps ${r.from}`).toBe(false);
      }
    }
  });

  it('every real /api path is a Function path and the fallback excludes exactly those', async () => {
    const fb = await configOf('api-fallback.mts');
    expect(fb.path).toBe('/api/*');
    const others = new Set<string>();
    for (const f of files.filter((x) => x !== 'api-fallback.mts')) for (const p of pathsOf(await configOf(f))) others.add(p);
    const apiPaths = [...others].filter((p) => p.startsWith('/api/'));
    expect(apiPaths.length).toBeGreaterThanOrEqual(8);
    expect([...(fb.excludedPath ?? [])].sort()).toEqual(apiPaths.sort());
  });

  it('job-background has no path (only /.netlify/functions/job-background) and is not scheduled', async () => {
    const c = await configOf('job-background.mts');
    expect(c.path).toBeUndefined();
    expect(JSON.stringify(c)).not.toContain('schedule');
  });
});
