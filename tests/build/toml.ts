// Test helper (not a test file): read a TOML file through Python's tomllib (no TOML parser is installed for Node), and
// the Netlify matching rules the header checks need. `python3` is on every CI runner and on Netlify's build image.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export interface Redirect {
  from: string;
  to: string;
  status?: number;
  force?: boolean;
}
export interface HeaderRule {
  for: string;
  values: Record<string, string>;
}
export interface NetlifyToml {
  build?: { command?: string; publish?: string; environment?: Record<string, string> };
  functions?: { directory?: string; node_bundler?: string };
  context?: Record<string, unknown>;
  redirects?: Redirect[];
  headers?: HeaderRule[];
}

export const hasPython = spawnSync('python3', ['-I', '-c', 'import tomllib'], { encoding: 'utf8' }).status === 0;

export function parseToml(text: string): NetlifyToml {
  const run = spawnSync('python3', ['-I', '-c', 'import sys,tomllib,json; print(json.dumps(tomllib.loads(sys.stdin.read())))'], {
    input: text,
    encoding: 'utf8',
  });
  if (run.status !== 0) throw new Error(`toml parse failed: ${run.stderr}`);
  return JSON.parse(run.stdout) as NetlifyToml;
}

/** Conservative Netlify matching, as in knowledge example 03: `/x/*` also matches `/x`; `:name` is one segment. */
export function matches(pattern: string, requestPath: string): boolean {
  if (pattern.endsWith('/*')) {
    const base = pattern.slice(0, -2);
    return base === '' || requestPath === base || requestPath === `${base}/` || requestPath.startsWith(`${base}/`);
  }
  const rx = new RegExp('^' + pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/:[A-Za-z]+/g, '[^/]+').replace(/\*/g, '.*') + '/?$');
  return rx.test(requestPath);
}

export const cspOf = (rule: HeaderRule): string | undefined => {
  const key = Object.keys(rule.values).find((k) => k.toLowerCase() === 'content-security-policy');
  return key === undefined ? undefined : rule.values[key];
};

export function directives(csp: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of csp.split(';')) {
    const p = part.trim();
    if (p === '') continue;
    const [name = '', ...rest] = p.split(/\s+/);
    out[name] = rest.join(' ');
  }
  return out;
}
