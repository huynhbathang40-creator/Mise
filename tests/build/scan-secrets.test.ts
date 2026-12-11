import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { anthropicWithoutKey, findServiceRoleJwt, scanDist, scanSource } from '../../scripts/scan-secrets.mjs';
import { ROOT } from './toml.ts';

const dirs: string[] = [];
function tmp(): string {
  const d = mkdtempSync(path.join(tmpdir(), 'mise-scan-'));
  dirs.push(d);
  return d;
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function dist(files: Record<string, string | Buffer>): string {
  const d = tmp();
  for (const [name, body] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(d, name)), { recursive: true });
    writeFileSync(path.join(d, name), body);
  }
  return d;
}
const rules = (found: { rule: string }[]) => found.map((f) => f.rule).join(' | ');

describe('scanDist', () => {
  it('passes a clean site, including supabase-js style refusal guards', () => {
    const d = dist({
      'index.html': '<!doctype html><title>x</title>',
      'assets/a.js': 'const g=e=>e.startsWith(`sb_publishable_`)||e.startsWith(`sb_secret_`);/service_role/i.test(k);',
      'assets/b.wasm': Buffer.from([0, 97, 115, 109, 1, 0, 0, 0, 0xff, 0x80]),
    });
    expect(scanDist(d)).toEqual([]);
  });

  // The mutation check (docs/09 B4): plant each pattern once and see the scan fail on it.
  const payloads: [string, string][] = [
    ['an Anthropic key', 'var k="sk-ant-api03-abcdef";'],
    ['a fake Anthropic key (interview 04 gap 4)', 'sk-ant-fake'],
    ['a fine-grained PAT', 'x="github_pat_11ABCDEFG0123456789_abcdefghij"'],
    ['a classic GitHub token', 'x="ghp_' + 'a'.repeat(36) + '"'],
    ['a Supabase secret key', 'x="sb_secret_' + 'A1b2'.repeat(6) + '"'],
    ['the Google client secret prefix', 'x="GOCSPX-abcdefghijklmnop"'],
    ['a never-set variable name', 'process.env.SUPABASE_SERVICE_ROLE_KEY'],
    ['a prompt hash', '{"prompt_sha":"abc"}'],
    ['the prompt sentinel', '## Before you answer\nRead every file'],
    ['agent path text', 'see .claude/agents/orchestrator.md'],
    ['the knowledge-file marker', '<knowledge_file path="knowledge/x.md">'],
  ];
  it.each(payloads)('fails on %s, in a map, a worker and a service worker alike', (_label, payload) => {
    for (const file of ['assets/app.js', 'assets/app.js.map', 'assets/db.worker.js', 'sw.js', 'index.html']) {
      expect(scanDist(dist({ [file]: `/* ${payload} */` })).length, file).toBeGreaterThan(0);
    }
    const inBinary = dist({ 'assets/x.wasm': Buffer.concat([Buffer.from([0, 1, 2, 255]), Buffer.from(payload), Buffer.from([0, 9])]) });
    expect(scanDist(inBinary).length).toBeGreaterThan(0);
  });

  it('fails on a service-role JWT, and passes an anon JWT', () => {
    const jwt = (role: string) => ['eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9', Buffer.from(JSON.stringify({ iss: 'supabase', role })).toString('base64url'), 'c2lnbmF0dXJlc2lnbg'].join('.');
    expect(rules(scanDist(dist({ 'assets/a.js': `k="${jwt('service_role')}"` })))).toContain('service-role JWT');
    expect(scanDist(dist({ 'assets/a.js': `k="${jwt('anon')}"` }))).toEqual([]);
    expect(findServiceRoleJwt(Buffer.from('no token here'))).toBe(false);
  });

  it('fails on a file named agents.json, wherever it is', () => {
    expect(rules(scanDist(dist({ 'agents.json': '{}' })))).toContain('agents.json');
    expect(rules(scanDist(dist({ 'assets/deep/agents.json': '[]' })))).toContain('agents.json');
  });

  it('never prints the matched text', () => {
    const d = dist({ 'a.js': 'sk-ant-api03-TOPSECRETTOPSECRET' });
    expect(JSON.stringify(scanDist(d))).not.toContain('TOPSECRET');
  });

  it('fails when the directory is missing', () => {
    expect(scanDist(path.join(tmp(), 'nope'))).toHaveLength(1);
  });
});

describe('anthropicWithoutKey', () => {
  it('flags a client built without an explicit apiKey', () => {
    expect(anthropicWithoutKey('const c = new Anthropic();')).toHaveLength(1);
    expect(anthropicWithoutKey('const c = new Anthropic({ maxRetries: 0 });')).toHaveLength(1);
    expect(anthropicWithoutKey('const c = new Anthropic( )')).toHaveLength(1);
  });
  it('accepts an explicit apiKey, including a nested call', () => {
    expect(anthropicWithoutKey('new Anthropic({ apiKey: requireEnv("ANTHROPIC_INSIGHTS_KEY") })')).toEqual([]);
    expect(anthropicWithoutKey('new Anthropic({\n  apiKey: requireEnv(name),\n  maxRetries: 0 })')).toEqual([]);
  });
});

describe('scanSource', () => {
  function tree(files: Record<string, string>): string {
    const d = tmp();
    for (const [name, body] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(d, name)), { recursive: true });
      writeFileSync(path.join(d, name), body);
    }
    return d;
  }
  it('passes the repository as it is', () => {
    expect(scanSource(ROOT)).toEqual([]);
  });
  it('CN14: a Function that names a never-set Supabase value fails', () => {
    for (const word of ['service_role', 'sb_secret_', 'SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_JWT_SECRET']) {
      expect(scanSource(tree({ 'netlify/functions/x.mts': `const a = "${word}";` })).length, word).toBeGreaterThan(0);
    }
  });
  it('the same words are allowed in src (client refusal guards), but real key shapes are not', () => {
    expect(scanSource(tree({ 'src/app/api/auth.ts': 'if (/^sb_secret_/i.test(k) || /service_role/i.test(k)) return null;' }))).toEqual([]);
    expect(scanSource(tree({ 'src/app/api/auth.ts': 'const k = "sb_secret_abcdefghijklmnopqrst";' })).length).toBeGreaterThan(0);
  });
  it('fails a client without apiKey, in any Function or src file', () => {
    expect(scanSource(tree({ 'netlify/functions/_lib/a.ts': 'const c = new Anthropic();' })).length).toBe(1);
    expect(scanSource(tree({ 'netlify/functions/_lib/a.ts': 'const c = new Anthropic({ apiKey: k });' }))).toEqual([]);
  });
  it('ignores _generated and test files', () => {
    expect(scanSource(tree({ 'netlify/functions/_generated/agents.json': '{"x":"service_role"}', 'netlify/functions/x.test.ts': 'service_role' }))).toEqual([]);
  });
  it('fails a CSP <meta> tag in an HTML entry', () => {
    expect(scanSource(tree({ 'index.html': '<meta http-equiv="Content-Security-Policy" content="default-src *">' })).length).toBe(1);
  });
});

describe('the CLI', () => {
  it('exits 1 on a hit and 0 on a clean tree (npm run check:secrets)', () => {
    const script = path.join(ROOT, 'scripts/scan-secrets.mjs');
    const bad = dist({ 'a.js': 'sk-ant-xyz' });
    const empty = tmp();
    const run = (d: string) => spawnSync(process.execPath, [script, d, '--src-root', empty], { encoding: 'utf8' });
    expect(run(bad).status).toBe(1);
    const ok = dist({ 'index.html': 'hello' });
    expect(run(ok).status).toBe(0);
  });
});
