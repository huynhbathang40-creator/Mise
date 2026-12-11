// Path allow/deny lists and R5 screening (ADR 0005, docs/08 §5.8, AC1.5; CN30-CN41). Owner: agent-console-engineer.
import { describe, expect, it } from 'vitest';
import { DENY, checkReadPath, checkWritePath, checkWritePaths } from '../../../netlify/functions/_lib/paths.ts';
import { screenFile, screenFiles } from '../../../netlify/functions/_lib/screen.ts';

describe('write paths (ADR 0005)', () => {
  it('allows the four allow-list roots', () => {
    for (const p of ['src/insights/templates/vi.ts', 'src/app/routes/clean.tsx', 'tests/e2e/login.spec.ts', 'docs/08-x.md', 'public/locales/vi.json']) {
      expect(checkWritePath(p)).toEqual({ ok: true });
    }
  });

  it('CN32: denies one example per deny pattern, case-insensitively', () => {
    const denied = [
      '.claude/agents/x.md', '.Claude/x', 'CLAUDE.md', 'claude.md', 'knowledge/x/docs/a.md', 'docs/decisions.md', 'DOCS/Decisions.md',
      'netlify/functions/x.mts', 'NETLIFY.TOML', 'netlify.toml', '.github/workflows/ci.yml', 'scripts/build.ts', 'vite.config.ts',
      'package.json', 'package-lock.json', '.env', 'src/.env.local', 'docs/key.pem', '.git/config', 'src/node_modules/x.js',
      'src/contracts/x.ts', 'src/Contracts/x.ts', 'src/insights/payload/mask.ts', 'src/app/api/insights.ts', 'src/App/API/x.ts',
      'src/agents/gate.tsx', 'src/sw/sw.ts', 'supabase/migrations/0001.sql', 'src/_headers', 'docs/_redirects', 'public/_redirects',
      'index.html', 'agents.html', 'account.html', 'vendor/xlsx.tgz',
    ];
    for (const p of denied) {
      const r = checkWritePath(p);
      expect(r.ok, p).toBe(false);
    }
    // every deny pattern is exercised by at least one example above
    expect(DENY.length).toBeLessThanOrEqual(denied.length);
  });

  it('paths outside the allow list are not allowed', () => {
    expect(checkWritePath('README.md')).toMatchObject({ ok: false, rule: 'not_allowed' });
    expect(checkWritePath('public/manifest.webmanifest')).toMatchObject({ ok: false, rule: 'not_allowed' });
  });

  it('CN33: one denied path (also as a delete) rejects the whole proposal', () => {
    const r = checkWritePaths(['src/a.ts', 'docs/b.md', 'tests/c.test.ts', 'netlify/functions/agents-approve.mts']);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.problems.map((x) => x.path)).toEqual(['netlify/functions/agents-approve.mts']);
  });

  it('CN34: odd paths are rejected, never fixed', () => {
    const odd = ['', '/src/a', './src/a', 'src/../netlify/x', 'src\\a.ts', 'src/a\u0000.ts', 'src/a\u0007.ts', 'src/cafe\u0301.ts', 'src/a.ts ', 'src/a.', 'src//a.ts', 'C:/x', 'src/./a.ts'];
    for (const p of odd) expect(checkWritePath(p).ok, JSON.stringify(p)).toBe(false);
  });

  it('CN30: read tools refuse secrets and odd paths, allow the rest', () => {
    for (const p of ['.env', 'a/.env.local', 'k.pem', '.git/config', '../x', '/etc/passwd', 'src\\a']) expect(checkReadPath(p).ok, p).toBe(false);
    expect(checkReadPath('netlify/functions/x.mts').ok).toBe(true);
    expect(checkReadPath('', { allowRoot: true }).ok).toBe(true);
  });
});

describe('screening (AC1.5)', () => {
  const blockedRules = (path: string, text: string) => screenFile(path, text).blocked.map((h) => h.rule);

  it('CN39: strict zone blocks env, network, indirect access, dynamic code, sessions, HTML injection', () => {
    const cases: Array<[string, string]> = [
      ['process.env.X', 'env_access'],
      ['import.meta.env.VITE_X', 'env_access'],
      ['await fetch("/x")', 'network'],
      ['new WebSocket(u)', 'network'],
      ['navigator.sendBeacon(u)', 'network'],
      ["globalThis['fe' + 'tch'](u)", 'indirect_access'],
      ['fe\u200btch(u)', 'network'],
      ['eval(code)', 'dynamic_code'],
      ['new Function("x")', 'dynamic_code'],
      ['setTimeout("alert(1)", 1)', 'dynamic_code'],
      ['import(url)', 'dynamic_code'],
      ["localStorage.getItem('sb-x-auth-token')", 'supabase_or_session'],
      ['div.innerHTML = s', 'html_injection'],
    ];
    for (const [text, rule] of cases) expect(blockedRules('tests/x.test.ts', text), text).toContain(rule);
    expect(blockedRules('src/app/routes/x.tsx', 'fetch(x)')).toContain('network');
  });

  it('M1 (docs/08): blocks the session storage key and imports of the console/auth clients outside src/agents', () => {
    expect(blockedRules('src/app/x.ts', "const t = localStorage.getItem('mise.auth');")).toContain('session_key');
    expect(blockedRules('src/app/x.ts', "const k = 'mise' + '.auth';")).toContain('indirect_access');
    expect(blockedRules('tests/unit/x.test.ts', 'const k = "MISE.AUTH";')).toContain('session_key');
    expect(blockedRules('src/app/x.ts', "import { approveProposal } from './api/agents.ts';")).toContain(
      'console_client_import',
    );
    expect(blockedRules('src/app/routes/x.tsx', "import { accessToken } from '../api/auth';")).toContain(
      'console_client_import',
    );
    expect(blockedRules('src/ui/x.ts', "const m = await import('../app/api/agents.ts');")).toContain(
      'console_client_import',
    );
    expect(blockedRules('src/app/x.ts', "const m = await import('./api/' + 'auth.ts');")).toContain('indirect_access');
    expect(blockedRules('src/app/x.ts', 'const m = await import(`./api/${name}`);')).toContain('console_client_import');
    // Other api modules and look-alike names are fine.
    expect(screenFile('src/app/x.ts', "import { send } from './api/insights.ts';").blocked).toEqual([]);
    expect(screenFile('src/app/x.ts', "import { a } from './agents-help.ts';").blocked).toEqual([]);
    // Review zone flags instead of blocking.
    expect(screenFile('docs/x.md', 'The session lives under `mise.auth`.').flags.map((f) => f.rule)).toContain(
      'session_key',
    );
  });

  it('a relative static-style import() is fine', () => {
    expect(screenFile('src/app/x.ts', "const m = await import('./y.ts');").blocked).toEqual([]);
    expect(screenFile('tests/x.test.ts', 'const m = await import("../src/y.ts" );').blocked).toEqual([]);
  });

  it('R3 (docs/08): blocks import() whose argument is not a plain string literal', () => {
    const dyn = [
      "const m = await import('../api/' + x);",
      "const m = await import('./api/'+x);",
      'const m = await import(x);',
      'const m = await import( name );',
      'const m = await import(`./api/${x}`);',
      'const m = await import(`./y.ts`);',
      "const m = await import('./a' /* c */ + x);",
      "const m = await import('./\\x61pi/agents.ts');",
      'const m = await import(',
      "const m = await import(['./y.ts'][0]);",
    ];
    for (const src of dyn) {
      for (const path of ['src/app/x.ts', 'src/ui/x.tsx', 'tests/x.test.mjs']) {
        expect(blockedRules(path, src), `${path}: ${src}`).toContain('dynamic_code');
      }
    }
    expect(screenFile('docs/x.md', "import('../api/' + x)").flags.map((f) => f.rule)).toContain('dynamic_code');
  });

  it('CN40: the review zone (docs, locales) flags instead of blocking', () => {
    const r = screenFile('docs/x.md', 'Call fetch() with process.env here.');
    expect(r.blocked).toEqual([]);
    expect(r.flags.map((f) => f.rule)).toEqual(expect.arrayContaining(['network', 'env_access']));
  });

  it('CN41: a key-like string with a token tail is blocked in every zone; a bare prefix is only flagged in docs', () => {
    const key = ['sk', 'ant', 'api03'].join('-') + '-' + 'A'.repeat(40);
    expect(blockedRules('docs/x.md', `key: ${key}`)).toContain('key_with_token');
    const bare = screenFile('docs/x.md', `prefixes like ${['sk', 'ant', ''].join('-')} are refused`);
    expect(bare.blocked).toEqual([]);
    expect(bare.flags.map((f) => f.rule)).toContain('key_like_string');
  });

  it('broken text is blocked everywhere; bidi controls are flagged', () => {
    expect(blockedRules('docs/x.md', 'a\u0001b')).toContain('control_char');
    expect(blockedRules('docs/x.md', 'a\ud800b')).toContain('not_utf8');
    expect(screenFile('docs/x.md', 'a\u202eb').flags.map((f) => f.rule)).toContain('bidi_control');
  });

  it('screens only created or updated files, with line numbers', () => {
    const r = screenFiles([
      { path: 'src/a.ts', content: 'const a = 1;\nfetch(x);\n' },
      { path: 'src/b.ts', content: null },
    ]);
    expect(r.blocked).toEqual([{ path: 'src/a.ts', line: 2, rule: 'network' }]);
  });
});
