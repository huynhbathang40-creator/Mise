import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkEnv } from '../../scripts/assert-clean-env.mjs';
import { ROOT } from './toml.ts';

const REF = 'abcdefghijklmnopqrst';
const clean = {
  PATH: '/usr/bin',
  HOME: '/home/x',
  CI: 'true',
  NODE_ENV: 'production',
  VITE_SUPABASE_URL: `https://${REF}.supabase.co`,
  VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_abc123',
};

describe('checkEnv', () => {
  it('accepts exactly what the build command passes', () => {
    expect(checkEnv(clean, { requireSupabase: true })).toEqual([]);
  });
  it('accepts what the shell and npm add', () => {
    expect(checkEnv({ ...clean, PWD: '/x', SHLVL: '1', _: '/usr/bin/env', INIT_CWD: '/x', npm_lifecycle_event: 'build:ci', npm_config_user_agent: 'npm/10', NODE: '/usr/bin/node' })).toEqual([]);
  });
  it.each([
    'ANTHROPIC_INSIGHTS_KEY',
    'ANTHROPIC_AGENT_KEY',
    'ANTHROPIC_API_KEY',
    'ANTHROPIC_TEST_FAKE',
    'GITHUB_TOKEN',
    'GITHUB_REPO',
    'GOCSPX_X',
    'SUPABASE_SERVICE_ROLE_KEY',
    'SUPABASE_JWT_SECRET',
    'MY_PASSWORD',
  ])('fails on %s (interview 04 gap 4: a fake secret must break the build)', (name) => {
    const problems = checkEnv({ ...clean, [name]: 'x' });
    expect(problems.some((p) => p.startsWith(`${name}:`))).toBe(true);
  });
  it('fails on any unlisted variable, such as AGENTS_OWNER_USER_ID or URL', () => {
    expect(checkEnv({ ...clean, AGENTS_OWNER_USER_ID: 'x' })).toHaveLength(1);
    expect(checkEnv({ ...clean, URL: 'https://x' })).toHaveLength(1);
  });
  it('never prints a value', () => {
    expect(JSON.stringify(checkEnv({ ...clean, GITHUB_TOKEN: 'ghp_SUPERSECRETVALUE' }))).not.toContain('SUPERSECRET');
  });
  it('requires the two public values only with --require-supabase', () => {
    const bare: Record<string, string> = { ...clean };
    delete bare.VITE_SUPABASE_URL;
    delete bare.VITE_SUPABASE_PUBLISHABLE_KEY;
    expect(checkEnv(bare)).toEqual([]);
    expect(checkEnv(bare, { requireSupabase: true })).toHaveLength(2);
  });
  it('rejects a malformed Supabase URL and a secret-looking publishable key', () => {
    expect(checkEnv({ ...clean, VITE_SUPABASE_URL: `https://${REF}.supabase.co/` })).toHaveLength(1);
    expect(checkEnv({ ...clean, VITE_SUPABASE_URL: 'https://evil.example' })).toHaveLength(1);
    expect(checkEnv({ ...clean, VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_secret_abcdefghijklmnop' })).toHaveLength(1);
    const jwt = ['eyJhbGciOiJIUzI1NiJ9', Buffer.from(JSON.stringify({ role: 'service_role' })).toString('base64url'), 'sig'].join('.');
    expect(checkEnv({ ...clean, VITE_SUPABASE_PUBLISHABLE_KEY: jwt })).toHaveLength(1);
    const anon = ['eyJhbGciOiJIUzI1NiJ9', Buffer.from(JSON.stringify({ role: 'anon' })).toString('base64url'), 'sig'].join('.');
    expect(checkEnv({ ...clean, VITE_SUPABASE_PUBLISHABLE_KEY: anon })).toEqual([]);
  });
});

describe('the script under env -i', () => {
  const script = path.join(ROOT, 'scripts/assert-clean-env.mjs');
  const run = (extra: string[]) =>
    spawnSync('env', ['-i', `PATH=${process.env.PATH ?? ''}`, 'HOME=/tmp', 'CI=true', 'NODE_ENV=production', ...extra, process.execPath, script, '--require-supabase'], { encoding: 'utf8' });

  it('passes with only the allowed variables', () => {
    const r = run([`VITE_SUPABASE_URL=https://${REF}.supabase.co`, 'VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_x']);
    expect(r.status, r.stderr).toBe(0);
  });
  it('fails the build when a fake secret is added, without printing it', () => {
    const r = run([`VITE_SUPABASE_URL=https://${REF}.supabase.co`, 'VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_x', 'ANTHROPIC_TEST_FAKE=topsecretvalue']);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('ANTHROPIC_TEST_FAKE');
    expect(r.stderr + r.stdout).not.toContain('topsecretvalue');
  });
});
