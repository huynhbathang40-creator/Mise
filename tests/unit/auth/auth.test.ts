// @vitest-environment jsdom
// src/app/api/auth.ts: optional accounts (D17, ADR 0008). supabase-js is mocked; nothing touches a real project.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiError, makeAuthMock, TEST_ENV, type AuthMock } from './mock-supabase.ts';

const h = vi.hoisted(() => {
  const state = { auth: null as unknown as AuthMock, loaded: false, createClient: vi.fn() };
  state.createClient.mockImplementation(() => ({ auth: state.auth }));
  return state;
});
// The factory runs only when auth.ts dynamically imports supabase-js; `loaded` proves when that happens.
vi.mock('@supabase/supabase-js', () => {
  h.loaded = true;
  return { createClient: (...args: unknown[]) => h.createClient(...args) };
});

import * as A from '../../../src/app/api/auth.ts';

const ORIGIN = window.location.origin;

function configure(env: Partial<typeof TEST_ENV> = TEST_ENV) {
  vi.stubEnv('VITE_SUPABASE_URL', env.VITE_SUPABASE_URL ?? '');
  vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', env.VITE_SUPABASE_PUBLISHABLE_KEY ?? '');
}

beforeEach(() => {
  h.auth = makeAuthMock();
  h.createClient.mockClear();
  A.resetAuthForTests();
  localStorage.clear();
  window.history.replaceState(null, '', '/');
  configure();
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe('configuration', () => {
  it('is "not configured" when either public value is missing, and nothing else breaks', async () => {
    configure({ VITE_SUPABASE_URL: '', VITE_SUPABASE_PUBLISHABLE_KEY: '' });
    expect(A.isAuthConfigured()).toBe(false);
    expect(await A.logInWithEmail('a@example.com', 'x'.repeat(12))).toEqual({
      ok: false,
      reason: 'not-configured',
    });
    expect(await A.signUpWithEmail('a@example.com', 'x'.repeat(12))).toEqual({
      ok: false,
      reason: 'not-configured',
    });
    expect(await A.getAccessToken()).toBeNull();
    expect(A.readStoredAccount()).toBeNull();
    expect(h.createClient).not.toHaveBeenCalled();
  });

  it('refuses a secret / service-role key in the browser variable (D15, D17)', () => {
    const url = TEST_ENV.VITE_SUPABASE_URL;
    expect(
      A.readAuthConfig({ VITE_SUPABASE_URL: url, VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_secret_abc' }),
    ).toBeNull();
    expect(
      A.readAuthConfig({
        VITE_SUPABASE_URL: url,
        VITE_SUPABASE_PUBLISHABLE_KEY: 'eyJ.service_role.x',
      }),
    ).toBeNull();
    expect(
      A.readAuthConfig({
        VITE_SUPABASE_URL: 'http://evil.example',
        VITE_SUPABASE_PUBLISHABLE_KEY: 'k',
      }),
    ).toBeNull();
    expect(
      A.readAuthConfig({ VITE_SUPABASE_URL: 'not a url', VITE_SUPABASE_PUBLISHABLE_KEY: 'k' }),
    ).toBeNull();
    expect(A.readAuthConfig(TEST_ENV)).toEqual({
      url,
      publishableKey: TEST_ENV.VITE_SUPABASE_PUBLISHABLE_KEY,
    });
  });

  it('creates one PKCE client with the project URL and the publishable key', async () => {
    await A.logInWithEmail('a@example.com', 'pw-long-enough');
    await A.logOut();
    expect(h.createClient).toHaveBeenCalledTimes(1);
    const [url, key, opts] = h.createClient.mock.calls[0] as [
      string,
      string,
      { auth: Record<string, unknown> },
    ];
    expect(url).toBe(TEST_ENV.VITE_SUPABASE_URL);
    expect(key).toBe(TEST_ENV.VITE_SUPABASE_PUBLISHABLE_KEY);
    expect(opts.auth.flowType).toBe('pkce');
    expect(opts.auth.detectSessionInUrl).toBe(false);
    expect(opts.auth.storageKey).toBe(A.AUTH_STORAGE_KEY);
  });

  it('uses the site origin only under the same-site rewrite (ADR 0003 path A)', () => {
    const cfg = { url: TEST_ENV.VITE_SUPABASE_URL, publishableKey: 'k' };
    expect(A.supabaseBaseUrl(cfg, 'https://site.example', true)).toBe('https://site.example');
    expect(A.supabaseBaseUrl(cfg, 'https://site.example', false)).toBe(TEST_ENV.VITE_SUPABASE_URL);
  });
});

describe('sign up', () => {
  it('sends email, password and the confirm redirect, and never options.data (user_metadata)', async () => {
    expect(await A.signUpWithEmail('new@example.com', 'long-password-1')).toEqual({ ok: true });
    const arg = h.auth.signUp.mock.calls[0]?.[0] as { options: Record<string, unknown> };
    expect(arg).toEqual({
      email: 'new@example.com',
      password: 'long-password-1',
      options: { emailRedirectTo: `${ORIGIN}/account/confirm` },
    });
    expect('data' in arg.options).toBe(false);
  });

  it('treats "already registered" exactly like success (anti-enumeration)', async () => {
    h.auth.signUp.mockResolvedValueOnce({
      data: { user: null, session: null },
      error: apiError('user_already_exists', 422),
    } as never);
    expect(await A.signUpWithEmail('old@example.com', 'long-password-1')).toEqual({ ok: true });
  });

  it('maps weak_password and rate limits', async () => {
    h.auth.signUp.mockResolvedValueOnce({
      data: {},
      error: apiError('weak_password', 422),
    } as never);
    expect(await A.signUpWithEmail('a@example.com', 'long-password-1')).toMatchObject({
      reason: 'weak-password',
    });
    h.auth.signUp.mockResolvedValueOnce({
      data: {},
      error: apiError('over_email_send_rate_limit', 429),
    } as never);
    expect(await A.signUpWithEmail('a@example.com', 'long-password-1')).toMatchObject({
      reason: 'email-rate-limited',
    });
  });
});

describe('log in', () => {
  it('branches on error.code, not on the message', async () => {
    h.auth.signInWithPassword.mockResolvedValueOnce({
      data: {},
      error: apiError('invalid_credentials'),
    } as never);
    expect(await A.logInWithEmail('a@example.com', 'bad')).toEqual({
      ok: false,
      reason: 'invalid-credentials',
    });
    h.auth.signInWithPassword.mockResolvedValueOnce({
      data: {},
      error: apiError('email_not_confirmed'),
    } as never);
    expect(await A.logInWithEmail('a@example.com', 'pw')).toEqual({
      ok: false,
      reason: 'email-not-confirmed',
    });
    h.auth.signInWithPassword.mockResolvedValueOnce({
      data: {},
      error: apiError('', 429),
    } as never);
    expect(await A.logInWithEmail('a@example.com', 'pw')).toEqual({
      ok: false,
      reason: 'rate-limited',
    });
  });

  it('reports offline for a network failure and for a chunk that fails to load', async () => {
    const offline = Object.assign(new Error('x'), { name: 'AuthRetryableFetchError', status: 0 });
    h.auth.signInWithPassword.mockResolvedValueOnce({ data: {}, error: offline } as never);
    expect(await A.logInWithEmail('a@example.com', 'pw')).toEqual({ ok: false, reason: 'offline' });
    h.auth.signInWithPassword.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    expect(await A.logInWithEmail('a@example.com', 'pw')).toEqual({ ok: false, reason: 'offline' });
  });

  it('returns the email on success', async () => {
    expect(await A.logInWithEmail('a@example.com', 'pw')).toEqual({
      ok: true,
      email: 'a@example.com',
    });
  });
});

describe('Continue with Google', () => {
  it('asks for provider google, the callback redirect, and nothing else (no scopes, no offline access)', async () => {
    await A.continueWithGoogle('/dashboard');
    expect(h.auth.signInWithOAuth).toHaveBeenCalledWith({
      provider: 'google',
      options: { redirectTo: `${ORIGIN}/account/callback` },
    });
    expect(A.takeReturnTo()).toBe('/dashboard');
    expect(A.takeReturnTo()).toBe('/'); // read once
  });

  it('never stores a returnTo outside the allow list (no open redirect)', async () => {
    for (const bad of [
      'https://evil.example',
      '//evil.example',
      '/\\evil.example',
      'javascript:alert(1)',
      '/account/reset',
    ]) {
      await A.continueWithGoogle(bad);
      expect(A.takeReturnTo()).toBe('/');
    }
    expect(A.sanitizeReturnTo('/agents')).toBe('/agents');
    expect(A.sanitizeReturnTo(undefined)).toBe('/');
  });
});

describe('/account/callback', () => {
  it('exchanges ?code= once and removes it from the address bar', async () => {
    window.history.replaceState(null, '', '/account/callback?code=abc123');
    const r = await A.completeOAuthCallback(window.location.search);
    expect(r).toEqual({ ok: true, email: 'a@example.com' });
    expect(h.auth.exchangeCodeForSession).toHaveBeenCalledWith('abc123');
    expect(window.location.search).toBe('');
    expect(window.location.pathname).toBe('/account/callback');
  });

  it('maps access_denied to "cancelled" and other errors to "failed" with a safe code', async () => {
    expect(await A.completeOAuthCallback('?error=access_denied')).toEqual({
      ok: false,
      reason: 'oauth-cancelled',
    });
    expect(
      await A.completeOAuthCallback('?error=server_error&error_code=bad_oauth_state<script>'),
    ).toEqual({
      ok: false,
      reason: 'oauth-failed',
      code: 'bad_oauth_statescript',
    });
    expect(await A.completeOAuthCallback('')).toEqual({
      ok: false,
      reason: 'oauth-failed',
      code: 'missing_code',
    });
    expect(h.auth.exchangeCodeForSession).not.toHaveBeenCalled();
  });

  it('reports a missing verifier (another browser) as failed', async () => {
    h.auth.exchangeCodeForSession.mockResolvedValueOnce({
      data: {},
      error: apiError('bad_code_verifier'),
    } as never);
    expect(await A.completeOAuthCallback('?code=x')).toMatchObject({
      ok: false,
      reason: 'oauth-failed',
    });
  });
});

describe('email links (token_hash)', () => {
  it('accepts only the expected type and strips the link from the address bar', () => {
    window.history.replaceState(null, '', '/account/confirm?token_hash=abcdef123456&type=email');
    expect(A.readLinkToken(window.location.search, 'email')).toBe('abcdef123456');
    expect(window.location.search).toBe('');
    expect(A.readLinkToken('?token_hash=abcdef123456&type=recovery', 'email')).toBeNull();
    expect(A.readLinkToken('?token_hash=abcdef123456&type=email', 'recovery')).toBeNull();
    expect(A.readLinkToken('?token_hash=<x>&type=email', 'email')).toBeNull();
    expect(A.readLinkToken('', 'email')).toBeNull();
  });

  it('confirms with verifyOtp type email, and maps any failure to one "no longer works" state', async () => {
    expect(await A.confirmEmailLink('abcdef123456')).toEqual({ ok: true });
    expect(h.auth.verifyOtp).toHaveBeenCalledWith({ token_hash: 'abcdef123456', type: 'email' });
    h.auth.verifyOtp.mockResolvedValueOnce({
      data: {},
      error: apiError('otp_expired', 403),
    } as never);
    expect(await A.confirmEmailLink('abcdef123456')).toEqual({ ok: false, reason: 'link-expired' });
    h.auth.verifyOtp.mockResolvedValueOnce({
      data: {},
      error: apiError('something_else', 400),
    } as never);
    expect(await A.confirmEmailLink('abcdef123456')).toEqual({ ok: false, reason: 'link-expired' });
  });

  it('verifies a typed code with the same message for every failure', async () => {
    await A.verifyEmailCode('a@example.com', ' 123456 ', 'recovery');
    expect(h.auth.verifyOtp).toHaveBeenCalledWith({
      email: 'a@example.com',
      token: '123456',
      type: 'recovery',
    });
    h.auth.verifyOtp.mockResolvedValueOnce({
      data: {},
      error: apiError('otp_expired', 403),
    } as never);
    expect(await A.verifyEmailCode('a@example.com', '1', 'email')).toEqual({
      ok: false,
      reason: 'invalid-link',
    });
  });
});

describe('password reset', () => {
  it('sends the reset email to /account/reset and hides whether the account exists', async () => {
    expect(await A.sendPasswordReset('who@example.com')).toEqual({ ok: true });
    expect(h.auth.resetPasswordForEmail).toHaveBeenCalledWith('who@example.com', {
      redirectTo: `${ORIGIN}/account/reset`,
    });
    h.auth.resetPasswordForEmail.mockResolvedValueOnce({
      data: {},
      error: apiError('user_not_found', 400),
    } as never);
    expect(await A.sendPasswordReset('nobody@example.com')).toEqual({ ok: true });
  });

  it('verifies the recovery link, then calls updateUser with { password } only, then ends other sessions', async () => {
    expect(await A.verifyRecoveryLink('abcdef123456')).toEqual({ ok: true });
    expect(h.auth.verifyOtp).toHaveBeenCalledWith({ token_hash: 'abcdef123456', type: 'recovery' });
    expect(await A.setNewPassword('new-long-password')).toEqual({
      ok: true,
      othersSignedOut: true,
    });
    expect(h.auth.updateUser).toHaveBeenCalledWith({ password: 'new-long-password' });
    expect(h.auth.signOut).toHaveBeenCalledWith({ scope: 'others' });
  });

  it('never claims other devices were signed out when that call fails', async () => {
    h.auth.signOut.mockResolvedValueOnce({ error: apiError('unexpected_failure', 500) } as never);
    expect(await A.setNewPassword('new-long-password')).toEqual({
      ok: true,
      othersSignedOut: false,
    });
  });
});

describe('log out and tokens', () => {
  it('signs out this device only (scope local, not the global default)', async () => {
    expect(await A.logOut()).toEqual({ ok: true });
    expect(h.auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it('getAccessToken returns the session token, or null', async () => {
    expect(await A.getAccessToken()).toBeNull();
    h.auth.getSession.mockResolvedValueOnce({
      data: { session: { access_token: 'jwt.here' } },
      error: null,
    });
    expect(await A.getAccessToken()).toBe('jwt.here');
    h.auth.getSession.mockRejectedValueOnce(new Error('boom'));
    expect(await A.getAccessToken()).toBeNull();
  });
});

describe('display-only account state', () => {
  it('reads only the email and the provider; never a role or user_metadata', () => {
    const raw = JSON.stringify({
      access_token: 't',
      user: {
        email: 'me@example.com',
        app_metadata: { provider: 'google', role: 'super_admin' },
        user_metadata: { role: 'super_admin' },
      },
    });
    expect(A.parseStoredAccount(raw)).toEqual({ email: 'me@example.com', method: 'google' });
    expect(A.parseStoredAccount('{not json')).toBeNull();
    expect(A.parseStoredAccount(null)).toBeNull();
  });

  it('reads the stored session without loading supabase-js', () => {
    localStorage.setItem(
      A.AUTH_STORAGE_KEY,
      JSON.stringify({ user: { email: 'me@example.com', app_metadata: { provider: 'email' } } }),
    );
    expect(A.readStoredAccount()).toEqual({ email: 'me@example.com', method: 'email' });
    expect(h.createClient).not.toHaveBeenCalled();
  });
});

describe('error mapping', () => {
  it.each([
    ['invalid_credentials', 'invalid-credentials'],
    ['email_not_confirmed', 'email-not-confirmed'],
    ['over_request_rate_limit', 'rate-limited'],
    ['over_email_send_rate_limit', 'email-rate-limited'],
    ['weak_password', 'weak-password'],
    ['same_password', 'same-password'],
    ['email_address_invalid', 'invalid-email'],
    ['otp_expired', 'link-expired'],
    ['bad_oauth_state', 'oauth-failed'],
    ['identity_already_exists', 'identity-exists'],
    ['never_seen_before', 'unknown'],
  ])('%s -> %s', (code, reason) => {
    expect(A.classifyAuthError(apiError(code))).toBe(reason);
  });
  it('handles non-errors', () => {
    expect(A.classifyAuthError(null)).toBe('unknown');
    expect(A.classifyAuthError('x')).toBe('unknown');
  });
});

describe('source rules (the repo is public; D15, D17, ADR 0001)', () => {
  const root = path.resolve(__dirname, '../../..');
  const src = readFileSync(path.join(root, 'src/app/api/auth.ts'), 'utf8');
  const code = src.replace(/\/\/.*$/gm, '');

  it('auth.ts never sends user metadata, reads profiles, or names a secret env var', () => {
    expect(code).not.toMatch(/options:\s*\{[^}]*\bdata\s*:/);
    expect(code).not.toMatch(/updateUser\(\s*\{[^}]*\bdata\b/);
    expect(code).not.toMatch(/user_metadata|raw_user_meta_data/);
    expect(code).not.toMatch(/from\(\s*['"]profiles['"]\s*\)/);
    expect(code).not.toMatch(
      /SERVICE_ROLE|SUPABASE_SECRET|JWT_SECRET|import\.meta\.env\.(?!VITE_SUPABASE_URL|VITE_SUPABASE_PUBLISHABLE_KEY)/,
    );
    // updateUser is called exactly once, with { password } only.
    expect(code.match(/updateUser\(/g)).toHaveLength(1);
    expect(code).toMatch(/updateUser\(\{ password \}\)/);
  });

  it('no other file under src/ imports @supabase/*', () => {
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const f of readdirSync(dir)) {
        const p = path.join(dir, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(m?ts|tsx)$/.test(f) && /['"]@supabase\//.test(readFileSync(p, 'utf8')))
          offenders.push(path.relative(root, p));
      }
    };
    walk(path.join(root, 'src'));
    expect(offenders).toEqual(['src/app/api/auth.ts'.split('/').join(path.sep)]);
  });
});
