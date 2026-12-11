// Optional accounts (D17, ADR 0008). The ONLY module in the repo that imports @supabase/supabase-js (ADR 0001).
//
// Rules this file keeps (each one has a test in tests/unit/auth/):
// - Accounts are optional. If VITE_SUPABASE_URL / VITE_SUPABASE_PUBLISHABLE_KEY are unset, every call resolves to
//   { ok: false, reason: 'not-configured' } and nothing else in the app changes.
// - Only the project URL and the PUBLISHABLE key are used. Never a secret / service-role key or the JWT secret.
// - flowType 'pkce' is set explicitly (supabase-js 2.120 defaults to 'implicit').
// - We never send options.data to signUp or data to updateUser: user_metadata is user-writable and is never a
//   source of anything (docs/08 §5.4). updateUser only ever receives { password }.
// - supabase-js is loaded with a dynamic import, so data pages never download it (ADR 0003 path B rule). The
//   header status reads the stored session from localStorage for DISPLAY ONLY; the server decides every role.
// - The browser never reads public.profiles and never shows a role.
import { useSyncExternalStore } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';

/** The account routes (docs/11 §2.2). The three return routes are the only redirect allow-list entries. */
export const ACCOUNT_PATHS = {
  signUp: '/account/sign-up',
  logIn: '/account/log-in',
  forgot: '/account/forgot',
  callback: '/account/callback',
  confirm: '/account/confirm',
  reset: '/account/reset',
} as const;

/** Owner proposal docs/11 §2.5 (min 10, no composition rules). The server setting is the authority. */
export const MIN_PASSWORD_LENGTH = 10;

/** Fixed storage key, so the same session survives ADR 0003 path A or B and the header can read it without supabase-js. */
export const AUTH_STORAGE_KEY = 'mise.auth';
const RETURN_TO_KEY = 'mise.returnTo';

/**
 * ADR 0003: path A (same-site /auth/v1/* rewrite) sends auth calls to location.origin; path B calls the project URL.
 * Flip to true only after rewrite tests T1-T10 pass (docs/08 §5.4). The Functions always pin iss from
 * VITE_SUPABASE_URL, never from this value.
 */
export const AUTH_VIA_SAME_SITE_REWRITE: boolean = false;

/** Same-site app paths a sign-in may return to (UX S9). Never a full URL: no open redirect. */
const RETURN_TO_ALLOW = [
  '/',
  '/clean',
  '/dashboard',
  '/kit',
  '/learn',
  '/how-it-works',
  '/resources',
  '/agents',
] as const;

export interface AuthConfig {
  url: string;
  publishableKey: string;
}

type EnvLike = Partial<
  Record<'VITE_SUPABASE_URL' | 'VITE_SUPABASE_PUBLISHABLE_KEY', string | undefined>
>;

/** Reads the two public values. Returns null (accounts "not configured") if either is missing or looks wrong. */
export function readAuthConfig(env: EnvLike = import.meta.env): AuthConfig | null {
  const url = env.VITE_SUPABASE_URL?.trim();
  const publishableKey = env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim();
  if (!url || !publishableKey) return null;
  // A secret key in a VITE_ variable would ship to every browser. Refuse it outright (D15, D17).
  if (/^sb_secret_/i.test(publishableKey) || /service_role/i.test(publishableKey)) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (
    parsed.protocol !== 'https:' &&
    parsed.hostname !== 'localhost' &&
    parsed.hostname !== '127.0.0.1'
  ) {
    return null;
  }
  return { url: parsed.origin, publishableKey };
}

export function isAuthConfigured(): boolean {
  return readAuthConfig() !== null;
}

/** Base URL for the browser client (ADR 0003). */
export function supabaseBaseUrl(config: AuthConfig, origin: string, sameSite: boolean): string {
  return sameSite ? origin : config.url;
}

// ---------------------------------------------------------------------------------------------------------------
// Client (lazy, one per page)

let clientPromise: Promise<SupabaseClient | null> | null = null;
let unsubscribeClient: (() => void) | null = null;

async function getClient(): Promise<SupabaseClient | null> {
  if (clientPromise) return clientPromise;
  const config = readAuthConfig();
  if (!config) return null;
  clientPromise = (async () => {
    const { createClient } = await import('@supabase/supabase-js');
    const client = createClient(
      supabaseBaseUrl(config, window.location.origin, AUTH_VIA_SAME_SITE_REWRITE),
      config.publishableKey,
      {
        auth: {
          flowType: 'pkce',
          persistSession: true,
          autoRefreshToken: true,
          // The PKCE code is exchanged explicitly, and only on /account/callback. No other page ever acts on ?code=.
          detectSessionInUrl: false,
          storageKey: AUTH_STORAGE_KEY,
        },
      },
    );
    const { data } = client.auth.onAuthStateChange(() => notify());
    unsubscribeClient = () => data.subscription.unsubscribe();
    return client;
  })();
  try {
    return await clientPromise;
  } catch {
    // The chunk failed to load (offline on first visit). Allow a later retry.
    clientPromise = null;
    throw new Error('auth client unavailable');
  }
}

/** Test hook: drops the cached client so a test can change env and mocks. */
export function resetAuthForTests(): void {
  unsubscribeClient?.();
  unsubscribeClient = null;
  clientPromise = null;
  cachedRaw = undefined;
  cachedAccount = null;
}

// ---------------------------------------------------------------------------------------------------------------
// Outcomes and error mapping

export type AuthFailure =
  | 'not-configured'
  | 'offline'
  | 'invalid-credentials'
  | 'email-not-confirmed'
  | 'rate-limited'
  | 'email-rate-limited'
  | 'weak-password'
  | 'same-password'
  | 'invalid-email'
  | 'link-expired'
  | 'invalid-link'
  | 'oauth-cancelled'
  | 'oauth-failed'
  | 'identity-exists'
  | 'unknown';

export type AuthResult<T = object> =
  ({ ok: true } & T) | { ok: false; reason: AuthFailure; code?: string };

const fail = (
  reason: AuthFailure,
  code?: string,
): { ok: false; reason: AuthFailure; code?: string } =>
  code ? { ok: false, reason, code } : { ok: false, reason };

/** Maps a supabase-js error to a UI reason. Branches on error.code / name, never on error.message (docs/11 §2.3). */
export function classifyAuthError(error: unknown): AuthFailure {
  if (!error || typeof error !== 'object') return 'unknown';
  const e = error as { code?: unknown; name?: unknown; status?: unknown };
  const code = typeof e.code === 'string' ? e.code : '';
  const name = typeof e.name === 'string' ? e.name : '';
  if (name === 'AuthRetryableFetchError' || name === 'TypeError') return 'offline';
  switch (code) {
    case 'invalid_credentials':
      return 'invalid-credentials';
    case 'email_not_confirmed':
      return 'email-not-confirmed';
    case 'over_request_rate_limit':
    case 'over_sms_send_rate_limit':
      return 'rate-limited';
    case 'over_email_send_rate_limit':
      return 'email-rate-limited';
    case 'weak_password':
      return 'weak-password';
    case 'same_password':
      return 'same-password';
    case 'email_address_invalid':
    case 'email_address_not_authorized':
    case 'validation_failed':
      return 'invalid-email';
    case 'otp_expired':
    case 'flow_state_expired':
      return 'link-expired';
    case 'bad_code_verifier':
    case 'flow_state_not_found':
    case 'bad_oauth_state':
    case 'bad_oauth_callback':
      return 'oauth-failed';
    case 'identity_already_exists':
    case 'email_exists':
      return 'identity-exists';
  }
  if (e.status === 429) return 'rate-limited';
  return 'unknown';
}

/** A short, safe support code (UX S9 "Code: {code}"): lowercase letters, digits and underscores only. */
function safeCode(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const c = raw
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '')
    .slice(0, 40);
  return c || undefined;
}

async function run<T extends object>(
  fn: (client: SupabaseClient) => Promise<AuthResult<T>>,
): Promise<AuthResult<T>> {
  let client: SupabaseClient | null;
  try {
    client = await getClient();
  } catch {
    return fail('offline');
  }
  if (!client) return fail('not-configured');
  try {
    return await fn(client);
  } catch (err) {
    return fail(classifyAuthError(err));
  } finally {
    notify();
  }
}

function origin(): string {
  return window.location.origin;
}

// ---------------------------------------------------------------------------------------------------------------
// Flows (docs/11 §2.3, §3.1)

/** Sign up. "user already registered" is shown exactly like success (anti-enumeration, UX S3). */
export function signUpWithEmail(email: string, password: string): Promise<AuthResult> {
  return run(async (client) => {
    const { error } = await client.auth.signUp({
      email,
      password,
      options: { emailRedirectTo: origin() + ACCOUNT_PATHS.confirm },
    });
    if (!error) return { ok: true };
    const code = (error as { code?: string }).code;
    if (code === 'user_already_exists' || code === 'email_exists') return { ok: true };
    return fail(classifyAuthError(error));
  });
}

export function logInWithEmail(
  email: string,
  password: string,
): Promise<AuthResult<{ email: string }>> {
  return run(async (client) => {
    const { data, error } = await client.auth.signInWithPassword({ email, password });
    if (error) return fail(classifyAuthError(error));
    return { ok: true, email: data.user?.email ?? email };
  });
}

/** Leaves for Google. No extra scopes, no offline access; provider tokens are never stored. */
export function continueWithGoogle(returnTo?: string): Promise<AuthResult> {
  if (returnTo !== undefined) saveReturnTo(returnTo);
  return run(async (client) => {
    const { error } = await client.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: origin() + ACCOUNT_PATHS.callback },
    });
    if (error) return fail(classifyAuthError(error));
    return { ok: true };
  });
}

/**
 * /account/callback: exchanges ?code= for a session (same browser only, PKCE) or reports Google's error.
 * Removes the query from the address bar either way.
 */
export function completeOAuthCallback(search: string): Promise<AuthResult<{ email: string }>> {
  const params = new URLSearchParams(search);
  const code = params.get('code');
  const oauthError = params.get('error');
  const errorCode = params.get('error_code');
  stripQuery();
  if (oauthError) {
    if (oauthError === 'access_denied') return Promise.resolve(fail('oauth-cancelled'));
    return Promise.resolve(fail('oauth-failed', safeCode(errorCode ?? oauthError)));
  }
  if (!code) return Promise.resolve(fail('oauth-failed', 'missing_code'));
  return run(async (client) => {
    const { data, error } = await client.auth.exchangeCodeForSession(code);
    if (error) {
      const reason = classifyAuthError(error);
      const r: AuthFailure =
        reason === 'unknown' || reason === 'link-expired' ? 'oauth-failed' : reason;
      return fail(r, safeCode((error as { code?: string }).code));
    }
    return { ok: true, email: data.user?.email ?? '' };
  });
}

export type LinkType = 'email' | 'recovery';

/**
 * Reads token_hash from a confirm/reset link, accepting only the expected type, and removes the parameters from
 * the address bar (docs/11 §2.4 item 2). Returns null for a missing or wrong-type link.
 */
export function readLinkToken(search: string, expected: LinkType): string | null {
  const params = new URLSearchParams(search);
  const tokenHash = params.get('token_hash');
  const type = params.get('type');
  if (params.has('token_hash') || params.has('type') || params.has('code')) stripQuery();
  if (!tokenHash || type !== expected) return null;
  if (!/^[A-Za-z0-9_-]{8,256}$/.test(tokenHash)) return null;
  return tokenHash;
}

/** /account/confirm, called only after the person taps "Confirm my email" (never on load). */
export function confirmEmailLink(tokenHash: string): Promise<AuthResult> {
  return run(async (client) => {
    const { error } = await client.auth.verifyOtp({ token_hash: tokenHash, type: 'email' });
    if (error) return fail(linkFailure(error));
    return { ok: true };
  });
}

/** The "Enter the code" screen (docs/11 §2.4 item 3). Same message for a wrong, used or expired code. */
export function verifyEmailCode(email: string, token: string, type: LinkType): Promise<AuthResult> {
  return run(async (client) => {
    const { error } = await client.auth.verifyOtp({ email, token: token.trim(), type });
    if (error) {
      const reason = classifyAuthError(error);
      return fail(reason === 'offline' || reason === 'rate-limited' ? reason : 'invalid-link');
    }
    return { ok: true };
  });
}

function linkFailure(error: unknown): AuthFailure {
  const reason = classifyAuthError(error);
  if (reason === 'offline' || reason === 'rate-limited') return reason;
  // Expired, already used, or unknown token: the UI shows one "no longer works" state.
  return 'link-expired';
}

export function resendSignupEmail(email: string): Promise<AuthResult> {
  return run(async (client) => {
    const { error } = await client.auth.resend({
      type: 'signup',
      email,
      options: { emailRedirectTo: origin() + ACCOUNT_PATHS.confirm },
    });
    if (error) return fail(classifyAuthError(error));
    return { ok: true };
  });
}

/** Forgot password. Success and "no such account" look the same (UX S7). */
export function sendPasswordReset(email: string): Promise<AuthResult> {
  return run(async (client) => {
    const { error } = await client.auth.resetPasswordForEmail(email, {
      redirectTo: origin() + ACCOUNT_PATHS.reset,
    });
    if (error) {
      const reason = classifyAuthError(error);
      if (reason === 'offline' || reason === 'rate-limited' || reason === 'email-rate-limited')
        return fail(reason);
      if (reason === 'invalid-email') return fail(reason);
    }
    return { ok: true };
  });
}

/**
 * Sets a new password on the current (recovery) session, then ends this user's other sessions.
 * `othersSignedOut` is true only if that call succeeded, so the UI never claims it falsely (UX S8).
 */
export function setNewPassword(
  password: string,
): Promise<AuthResult<{ othersSignedOut: boolean }>> {
  return run(async (client) => {
    const { error } = await client.auth.updateUser({ password });
    if (error) return fail(classifyAuthError(error));
    let othersSignedOut = false;
    try {
      const { error: outError } = await client.auth.signOut({ scope: 'others' });
      othersSignedOut = !outError;
    } catch {
      othersSignedOut = false;
    }
    return { ok: true, othersSignedOut };
  });
}

/** /account/reset with a token_hash link: verify on the "Save password" tap, then set the password. */
export function verifyRecoveryLink(tokenHash: string): Promise<AuthResult> {
  return run(async (client) => {
    const { error } = await client.auth.verifyOtp({ token_hash: tokenHash, type: 'recovery' });
    if (error) return fail(linkFailure(error));
    return { ok: true };
  });
}

/** Sign out of THIS device only. supabase-js removes the local session before the network call, so it works offline. */
export function logOut(): Promise<AuthResult> {
  return run(async (client) => {
    const { error } = await client.auth.signOut({ scope: 'local' });
    if (error && classifyAuthError(error) !== 'offline') return fail(classifyAuthError(error));
    return { ok: true };
  });
}

/**
 * The access token for `/api/agents/*` calls only (src/app/api/agents.ts). Never attach it to /api/insights or
 * /api/worldbank (D19). Refreshes if needed; null when signed out or not configured.
 */
export async function getAccessToken(): Promise<string | null> {
  let client: SupabaseClient | null;
  try {
    client = await getClient();
  } catch {
    return null;
  }
  if (!client) return null;
  try {
    const { data, error } = await client.auth.getSession();
    if (error) return null;
    return data.session?.access_token ?? null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Display-only account state (header, account screens). Never an authorization input.

export interface StoredAccount {
  email: string;
  method: 'email' | 'google' | 'other';
}

let cachedRaw: string | null | undefined;
let cachedAccount: StoredAccount | null = null;
const listeners = new Set<() => void>();

function readRaw(): string | null {
  try {
    return localStorage.getItem(AUTH_STORAGE_KEY);
  } catch {
    return null;
  }
}

/** Parses the stored session for display. Reads only user.email and the sign-in provider. */
export function parseStoredAccount(raw: string | null): StoredAccount | null {
  if (!raw) return null;
  try {
    const s = JSON.parse(raw) as {
      user?: { email?: unknown; app_metadata?: { provider?: unknown } };
    };
    const email = s?.user?.email;
    if (typeof email !== 'string' || !email) return null;
    const provider = s.user?.app_metadata?.provider;
    const method = provider === 'google' ? 'google' : provider === 'email' ? 'email' : 'other';
    return { email, method };
  } catch {
    return null;
  }
}

export function readStoredAccount(): StoredAccount | null {
  if (!isAuthConfigured()) return null;
  const raw = readRaw();
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cachedAccount = parseStoredAccount(raw);
  }
  return cachedAccount;
}

function notify(): void {
  listeners.forEach((l) => l());
}

function onStorage(e: StorageEvent): void {
  if (e.key === null || e.key === AUTH_STORAGE_KEY) notify();
}

export function subscribeAccount(cb: () => void): () => void {
  listeners.add(cb);
  if (listeners.size === 1 && typeof window !== 'undefined')
    window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(cb);
    if (listeners.size === 0 && typeof window !== 'undefined')
      window.removeEventListener('storage', onStorage);
  };
}

/** React hook: the signed-in email (display only), or null. Loads no supabase-js. */
export function useAccount(): StoredAccount | null {
  return useSyncExternalStore(subscribeAccount, readStoredAccount, () => null);
}

// ---------------------------------------------------------------------------------------------------------------
// returnTo (UX S9) and URL hygiene

export function sanitizeReturnTo(path: unknown): string {
  if (typeof path !== 'string') return '/';
  return (RETURN_TO_ALLOW as readonly string[]).includes(path) ? path : '/';
}

export function saveReturnTo(path: string): void {
  try {
    localStorage.setItem(RETURN_TO_KEY, sanitizeReturnTo(path));
  } catch {
    /* storage unavailable: return to Home */
  }
}

/** Reads and clears the saved return path. Always an allow-listed app path. */
export function takeReturnTo(): string {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(RETURN_TO_KEY);
    localStorage.removeItem(RETURN_TO_KEY);
  } catch {
    raw = null;
  }
  return sanitizeReturnTo(raw);
}

function stripQuery(): void {
  try {
    window.history.replaceState(window.history.state, '', window.location.pathname);
  } catch {
    /* ignore */
  }
}
