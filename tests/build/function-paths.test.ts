// Guards the production bug where a forced `/api/*` redirect shadowed every Function's `config.path` (404, no invocation).
// Reads every netlify/functions/*.mts `config` (no hand-kept list) and checks them against netlify.toml.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROOT, hasPython, matches, parseToml } from './toml.ts';

const dir = path.join(ROOT, 'netlify/functions');
const files = readdirSync(dir).filter((f) => f.endsWith('.mts'));

// Static read of the `export const config = { ... }` literal. Function modules are NOT imported: that would pull
// _lib/agents-data.ts, which needs netlify/functions/_generated/agents.json, and Netlify runs tests before it is built.
type StaticConfig = { path?: string | string[]; excludedPath?: string[]; text: string };

function stripComments(src: string): string {
  let out = '';
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (c === "'" || c === '"' || c === '`') {
      const q = c;
      out += c;
      for (i++; i < src.length && src[i] !== q; i++) {
        if (src[i] === '\\') out += src[i++]!;
        out += src[i] ?? '';
      }
      out += q;
    } else if (c === '/' && src[i + 1] === '/') {
      while (i < src.length && src[i] !== '\n') i++;
      out += '\n';
    } else if (c === '/' && src[i + 1] === '*') {
      i = src.indexOf('*/', i + 2) + 1;
      if (i === 0) throw new Error('unterminated block comment');
    } else out += c;
  }
  return out;
}

function literalOf(file: string, src: string): string | undefined {
  const m = /export\s+const\s+config\b[^=]*=\s*/.exec(src);
  if (!m) return undefined;
  let i = m.index + m[0].length;
  if (src[i] !== '{') throw new Error(`${file}: config is not an object literal`);
  const start = i;
  let depth = 0;
  for (; i < src.length; i++) {
    const c = src[i]!;
    if (c === "'" || c === '"' || c === '`') {
      for (i++; i < src.length && src[i] !== c; i++) if (src[i] === '\\') i++;
    } else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return src.slice(start, i + 1);
  }
  throw new Error(`${file}: unbalanced braces in config`);
}

// Value of a top-level key: a quoted string or an array of quoted strings. Anything else throws.
function stringsOf(file: string, lit: string, key: string): string | string[] | undefined {
  let depth = 0;
  for (let i = 0; i < lit.length; i++) {
    const c = lit[i]!;
    if (c === "'" || c === '"' || c === '`') {
      for (i++; i < lit.length && lit[i] !== c; i++) if (lit[i] === '\\') i++;
    } else if (c === '{' || c === '[') depth++;
    else if (c === '}' || c === ']') depth--;
    else if (depth === 1 && lit.startsWith(key, i) && /[\s,{]/.test(lit[i - 1] ?? '') && /^\s*:/.test(lit.slice(i + key.length))) {
      const rest = lit.slice(i + key.length).replace(/^\s*:\s*/, '');
      const str = /^(['"])([^'"\\]*)\1/.exec(rest);
      if (str) return str[2]!;
      const arr = /^\[([^\]]*)\]/.exec(rest);
      if (arr) {
        const items = [...arr[1]!.matchAll(/\s*(['"])([^'"\\]*)\1\s*(,|$)/g)];
        const consumed = items.map((x) => x[0]).join('');
        if (consumed.trim().replace(/,$/, '') !== arr[1]!.trim().replace(/,$/, '')) throw new Error(`${file}: cannot parse ${key} array`);
        return items.map((x) => x[2]!);
      }
      throw new Error(`${file}: cannot parse value of config.${key} (only string or string-array literals)`);
    }
  }
  return undefined;
}

function configOf(file: string): StaticConfig {
  const src = stripComments(readFileSync(path.join(dir, file), 'utf8'));
  const lit = literalOf(file, src);
  if (lit === undefined) return { text: '' }; // no config export at all (e.g. job-background)
  const path_ = stringsOf(file, lit, 'path');
  const excluded = stringsOf(file, lit, 'excludedPath');
  if (/\bpath\s*:/.test(lit) && path_ === undefined) throw new Error(`${file}: config.path present but not parsed`);
  if (/\bexcludedPath\s*:/.test(lit) && excluded === undefined) throw new Error(`${file}: config.excludedPath present but not parsed`);
  return { path: path_, excludedPath: excluded === undefined ? undefined : [excluded].flat(), text: lit };
}
const pathsOf = (c: StaticConfig): string[] => (c.path === undefined ? [] : Array.isArray(c.path) ? c.path : [c.path]);
// An example request path for a pattern: `:id` -> a value, `*` -> a segment.
const sample = (p: string): string => p.replace(/:[A-Za-z]+/g, 'abc123').replace(/\*/g, 'x');

const suite = hasPython ? describe : describe.skip;

suite('Function paths vs netlify.toml', () => {
  const reds = parseToml(readFileSync(path.join(ROOT, 'netlify.toml'), 'utf8')).redirects ?? [];

  it('reads at least the eight known Functions', () => {
    expect(files.length).toBeGreaterThanOrEqual(8);
  });

  it('no forced redirect covers any Function config.path', () => {
    const forced = reds.filter((r) => r.force === true);
    expect(forced.length).toBeGreaterThan(0);
    for (const f of files) {
      for (const p of pathsOf(configOf(f))) {
        for (const r of forced) expect(matches(r.from, sample(p)), `${f}: ${p} is shadowed by forced ${r.from}`).toBe(false);
      }
    }
  });

  it('no redirect of any kind covers a Function path (docs do not say who wins)', () => {
    for (const f of files) {
      for (const p of pathsOf(configOf(f))) {
        for (const r of reds) expect(matches(r.from, sample(p)), `${f}: ${p} overlaps ${r.from}`).toBe(false);
      }
    }
  });

  it('every real /api path is a Function path and the fallback excludes exactly those', () => {
    const fb = configOf('api-fallback.mts');
    expect(fb.path).toBe('/api/*');
    const others = new Set<string>();
    for (const f of files.filter((x) => x !== 'api-fallback.mts')) for (const p of pathsOf(configOf(f))) others.add(p);
    const apiPaths = [...others].filter((p) => p.startsWith('/api/'));
    expect(apiPaths.length).toBeGreaterThanOrEqual(8);
    expect([...(fb.excludedPath ?? [])].sort()).toEqual(apiPaths.sort());
  });

  it('job-background has no path (only /.netlify/functions/job-background) and is not scheduled', () => {
    const c = configOf('job-background.mts');
    expect(c.path).toBeUndefined();
    expect(c.text).not.toContain('schedule');
  });
});
