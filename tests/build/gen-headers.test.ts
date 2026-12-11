import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildHeaderRules, parseHeaders, renderHeaders, verifyHeaders } from '../../scripts/gen-headers.mjs';
import { ROOT } from './toml.ts';

const ORIGIN = 'https://abcdefghijklmnopqrst.supabase.co';
const SCRIPT = path.join(ROOT, 'scripts/gen-headers.mjs');
const run = (args: string[], env: Record<string, string>) =>
  spawnSync(process.execPath, [SCRIPT, ...args], { env: { PATH: process.env.PATH ?? '', ...env }, encoding: 'utf8' });

describe('scripts/gen-headers.mjs', () => {
  it('renders a _headers file that parses back to the same rules', () => {
    const rules = buildHeaderRules(ORIGIN);
    expect(parseHeaders(renderHeaders(rules))).toEqual(rules);
  });

  it('refuses an origin that is not a Supabase project origin', () => {
    expect(() => buildHeaderRules('https://evil.example')).toThrow();
    expect(() => buildHeaderRules(`${ORIGIN}/`)).toThrow();
  });

  it('without VITE_SUPABASE_URL the account pages keep connect-src \'self\' and name no origin', () => {
    const text = renderHeaders(buildHeaderRules(undefined));
    expect(text).not.toContain('supabase.co');
    expect(verifyHeaders(text, undefined)).toEqual([]);
  });

  it('verify passes for the matching origin and fails for another project, a missing one, or an unexpected one', () => {
    const text = renderHeaders(buildHeaderRules(ORIGIN));
    expect(verifyHeaders(text, ORIGIN)).toEqual([]);
    expect(verifyHeaders(text, 'https://zzzzzzzzzzzzzzzzzzzz.supabase.co').join()).toContain('exactly the origin');
    expect(verifyHeaders(renderHeaders(buildHeaderRules(undefined)), ORIGIN).join()).toContain('exactly the origin');
    expect(verifyHeaders(text, undefined).join()).toContain('VITE_SUPABASE_URL is not set');
    expect(verifyHeaders('/*\n  X-Content-Type-Options: nosniff\n', undefined).join()).toContain('no Content-Security-Policy');
  });

  it('the CLI writes the file from VITE_SUPABASE_URL, then --verify accepts it', () => {
    const d = mkdtempSync(path.join(tmpdir(), 'mise-headers-'));
    try {
      const out = path.join(d, 'dist', '_headers');
      const w = run(['--out', out, '--require-supabase'], { VITE_SUPABASE_URL: ORIGIN });
      expect(w.status, w.stderr).toBe(0);
      expect(readFileSync(out, 'utf8')).toContain(`connect-src 'self' ${ORIGIN};`);
      expect(run(['--verify', '--require-supabase', out], { VITE_SUPABASE_URL: ORIGIN }).status).toBe(0);
      expect(run(['--verify', '--require-supabase', out], { VITE_SUPABASE_URL: 'https://zzzzzzzzzzzzzzzzzzzz.supabase.co' }).status).toBe(1);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it('--require-supabase fails the build when VITE_SUPABASE_URL is missing; a bad value fails too', () => {
    const d = mkdtempSync(path.join(tmpdir(), 'mise-headers-'));
    try {
      const out = path.join(d, '_headers');
      expect(run(['--out', out, '--require-supabase'], {}).status).toBe(1);
      expect(run(['--out', out], { VITE_SUPABASE_URL: 'https://evil.example' }).status).toBe(1);
      expect(run(['--out', out], {}).status).toBe(0); // local build: lenient, account pages just cannot reach Supabase
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });
});
