import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PLACEHOLDER, checkOrigin, fillPlaceholder } from '../../scripts/check-supabase-origin.mjs';
import { ROOT } from './toml.ts';

const REF = 'abcdefghijklmnopqrst';
const ORIGIN = `https://${REF}.supabase.co`;
const toml = readFileSync(path.join(ROOT, 'netlify.toml'), 'utf8');

describe('check-supabase-origin', () => {
  it('the committed toml names one origin (the placeholder until the owner fills it in)', () => {
    expect(new Set(toml.match(/https:\/\/(<PROJECT-REF>|[a-z0-9]{20})\.supabase\.co/g)).size).toBe(1);
  });
  it('fails while the placeholder is there and VITE_SUPABASE_URL is set', () => {
    const p = checkOrigin(toml, ORIGIN);
    if (toml.includes(`https://${PLACEHOLDER}.supabase.co`)) expect(p.join()).toContain(PLACEHOLDER);
    else expect(p).toEqual([]);
  });
  it('--write fills the placeholder, after which the check passes', () => {
    const filled = fillPlaceholder(toml, ORIGIN);
    expect(filled).not.toContain(`https://${PLACEHOLDER}.supabase.co`);
    expect(checkOrigin(filled, ORIGIN)).toEqual([]);
  });
  it('fails when the toml and VITE_SUPABASE_URL name different projects', () => {
    const filled = fillPlaceholder(toml, ORIGIN);
    expect(checkOrigin(filled, 'https://zzzzzzzzzzzzzzzzzzzz.supabase.co').join()).toContain('must be the same project');
  });
  it('fails when VITE_SUPABASE_URL is unset or a toml has lost its origin', () => {
    expect(checkOrigin(toml, undefined).join()).toContain('VITE_SUPABASE_URL is not set');
    expect(checkOrigin('connect-src \'self\'', ORIGIN).join()).toContain('names no Supabase origin');
  });
  it('refuses to write something that is not a project origin', () => {
    expect(() => fillPlaceholder(toml, 'https://evil.example')).toThrow();
    expect(() => fillPlaceholder(toml, undefined)).toThrow();
  });
  it('the CLI --write edits only the file it is given', () => {
    const d = mkdtempSync(path.join(tmpdir(), 'mise-origin-'));
    try {
      const copy = path.join(d, 'netlify.toml');
      copyFileSync(path.join(ROOT, 'netlify.toml'), copy);
      const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts/check-supabase-origin.mjs'), '--write', copy], {
        env: { PATH: process.env.PATH ?? '', VITE_SUPABASE_URL: ORIGIN },
        encoding: 'utf8',
      });
      expect(r.status, r.stderr).toBe(0);
      expect(readFileSync(copy, 'utf8')).toContain(ORIGIN);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });
});
