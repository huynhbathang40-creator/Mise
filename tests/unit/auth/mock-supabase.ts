// Shared supabase-js mock for tests/unit/auth. Each test file calls vi.mock('@supabase/supabase-js', ...) with it.
import { vi } from 'vitest';

export function makeAuthMock() {
  const ok = { data: { user: { email: 'a@example.com' }, session: null }, error: null };
  return {
    signUp: vi.fn(async (...args: unknown[]) => (void args, ok)),
    signInWithPassword: vi.fn(async (...args: unknown[]) => (void args, ok)),
    signInWithOAuth: vi.fn(async (...args: unknown[]) => (void args, { data: {}, error: null })),
    exchangeCodeForSession: vi.fn(async (...args: unknown[]) => (void args, ok)),
    verifyOtp: vi.fn(async (...args: unknown[]) => (void args, ok)),
    resend: vi.fn(async (...args: unknown[]) => (void args, { data: {}, error: null })),
    resetPasswordForEmail: vi.fn(
      async (...args: unknown[]) => (void args, { data: {}, error: null }),
    ),
    updateUser: vi.fn(async (...args: unknown[]) => (void args, ok)),
    signOut: vi.fn(async (...args: unknown[]) => (void args, { error: null })),
    getSession: vi.fn(async () => ({ data: { session: null }, error: null }) as unknown),
    onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
  };
}

export type AuthMock = ReturnType<typeof makeAuthMock>;

/** A supabase-js style API error. */
export function apiError(code: string, status = 400) {
  return Object.assign(new Error('server message that the UI must never branch on'), {
    name: 'AuthApiError',
    code,
    status,
  });
}

export const TEST_ENV = {
  VITE_SUPABASE_URL: 'https://abcdefghijklmnop.supabase.co',
  VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test_only_not_a_secret',
};
