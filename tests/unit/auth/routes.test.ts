// @vitest-environment jsdom
// Account routes and the header status (UX docs/ux/02). supabase-js is mocked.
import '@testing-library/jest-dom/vitest';
import { createElement, type ComponentType } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiError, makeAuthMock, TEST_ENV, type AuthMock } from './mock-supabase.ts';

const h = vi.hoisted(() => {
  const state = { auth: null as unknown as AuthMock, createClient: vi.fn() };
  state.createClient.mockImplementation(() => ({ auth: state.auth }));
  return state;
});
vi.mock('@supabase/supabase-js', () => ({
  createClient: (...args: unknown[]) => h.createClient(...args),
}));

import { AUTH_STORAGE_KEY, resetAuthForTests } from '../../../src/app/api/auth.ts';
import LogIn from '../../../src/app/routes/account/log-in.tsx';
import SignUp from '../../../src/app/routes/account/sign-up.tsx';
import Forgot from '../../../src/app/routes/account/forgot.tsx';
import Confirm from '../../../src/app/routes/account/confirm.tsx';
import Reset from '../../../src/app/routes/account/reset.tsx';
import Callback, { resetCallbackForTests } from '../../../src/app/routes/account/callback.tsx';
import { AccountStatus } from '../../../src/app/routes/account/AccountStatus.tsx';
import en from '../../../src/locales/en/account.json';
import vi_ from '../../../src/locales/vi/account.json';

const show = (C: ComponentType, url = '/') => {
  window.history.replaceState(null, '', url);
  return render(createElement(C));
};
const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label, { selector: 'input' }), { target: { value } });

beforeEach(() => {
  h.auth = makeAuthMock();
  h.createClient.mockClear();
  resetAuthForTests();
  resetCallbackForTests();
  localStorage.clear();
  vi.stubEnv('VITE_SUPABASE_URL', TEST_ENV.VITE_SUPABASE_URL);
  vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', TEST_ENV.VITE_SUPABASE_PUBLISHABLE_KEY);
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

describe('copy', () => {
  it('EN and VI have the same keys and no empty strings', () => {
    expect(Object.keys(vi_).sort()).toEqual(Object.keys(en).sort());
    for (const v of [...Object.values(en), ...Object.values(vi_)]) expect(v.trim()).not.toBe('');
  });
  it('never mentions pricing or payment (D11)', () => {
    expect(JSON.stringify(en)).not.toMatch(/price|pricing|payment|upgrade|plan\b|subscribe/i);
  });
});

describe('not configured', () => {
  it('every account route shows "not set up" and no form; the status renders nothing', () => {
    vi.stubEnv('VITE_SUPABASE_URL', '');
    for (const C of [LogIn, SignUp, Forgot, Confirm, Reset]) {
      show(C);
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
        en['account.notConfigured.title'],
      );
      expect(screen.queryByRole('textbox')).toBeNull();
      cleanup();
    }
    const { container } = show(AccountStatus);
    expect(container).toBeEmptyDOMElement();
    expect(h.createClient).not.toHaveBeenCalled();
  });
});

describe('log in', () => {
  it('shows one message for a wrong email or password and clears only the password', async () => {
    h.auth.signInWithPassword.mockResolvedValueOnce({
      data: {},
      error: apiError('invalid_credentials'),
    } as never);
    show(LogIn, '/account/log-in');
    type(en['account.login.email'], 'a@example.com');
    type(en['account.login.password'], 'wrong-password');
    fireEvent.click(screen.getByRole('button', { name: en['account.login.submit'] }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(en['account.login.wrong']);
    expect(screen.getByLabelText(en['account.login.email'], { selector: 'input' })).toHaveValue(
      'a@example.com',
    );
    expect(screen.getByLabelText(en['account.login.password'], { selector: 'input' })).toHaveValue(
      '',
    );
    expect(
      screen.getByLabelText(en['account.login.password'], { selector: 'input' }),
    ).toHaveAttribute('aria-invalid', 'true');
  });

  it('switches to "confirm your email" for an unconfirmed account', async () => {
    h.auth.signInWithPassword.mockResolvedValueOnce({
      data: {},
      error: apiError('email_not_confirmed'),
    } as never);
    show(LogIn, '/account/log-in');
    type(en['account.login.email'], 'a@example.com');
    type(en['account.login.password'], 'pw-long-enough');
    fireEvent.click(screen.getByRole('button', { name: en['account.login.submit'] }));
    expect(await screen.findByText(en['account.unconfirmed.title'])).toBeInTheDocument();
  });

  it('show-password toggle is a pressed button with a changing name', () => {
    show(LogIn, '/account/log-in');
    const toggle = screen.getByRole('button', { name: en['account.password.show'] });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(toggle);
    expect(screen.getByRole('button', { name: en['account.password.hide'] })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('when signed in, shows the email and signs out this device only', async () => {
    localStorage.setItem(
      AUTH_STORAGE_KEY,
      JSON.stringify({ user: { email: 'me@example.com', app_metadata: { provider: 'google' } } }),
    );
    show(LogIn, '/account/log-in');
    expect(screen.getByText('me@example.com')).toBeInTheDocument();
    expect(screen.getByText(en['account.me.method.google'])).toBeInTheDocument();
    expect(screen.queryByText(/super_admin|role/i)).toBeNull();
    h.auth.signOut.mockImplementationOnce(async () => {
      localStorage.removeItem(AUTH_STORAGE_KEY);
      return { error: null };
    });
    fireEvent.click(screen.getByRole('button', { name: en['account.me.signOut'] }));
    expect(await screen.findByText(en['account.status.signedOut'])).toBeInTheDocument();
    expect(h.auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
  });
});

describe('sign up', () => {
  it('validates the password length before calling the server', async () => {
    show(SignUp, '/account/sign-up');
    type(en['account.login.email'], 'a@example.com');
    type(en['account.login.password'], 'short');
    fireEvent.click(screen.getByRole('button', { name: en['account.signup.submit'] }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Use at least 10 characters.');
    expect(h.auth.signUp).not.toHaveBeenCalled();
  });

  it('shows the same "check your email" for a new and an existing email', async () => {
    const texts: string[] = [];
    for (const error of [null, apiError('user_already_exists', 422)]) {
      h.auth.signUp.mockResolvedValueOnce({ data: { user: null, session: null }, error } as never);
      show(SignUp, '/account/sign-up');
      type(en['account.login.email'], 'a@example.com');
      type(en['account.login.password'], 'long-enough-password');
      fireEvent.click(screen.getByRole('button', { name: en['account.signup.submit'] }));
      await screen.findByText(en['account.check.title']);
      texts.push(document.body.textContent ?? '');
      cleanup();
    }
    expect(texts[0]).toBe(texts[1]);
  });
});

describe('forgot password', () => {
  it('shows the hedged reset wording whether or not the account exists', async () => {
    h.auth.resetPasswordForEmail.mockResolvedValueOnce({
      data: {},
      error: apiError('user_not_found'),
    } as never);
    show(Forgot, '/account/forgot');
    type(en['account.login.email'], 'nobody@example.com');
    fireEvent.click(screen.getByRole('button', { name: en['account.forgot.submit'] }));
    expect(
      await screen.findByText(en['account.check.reset'].replace('{email}', 'nobody@example.com')),
    ).toBeInTheDocument();
  });
});

describe('/account/confirm', () => {
  it('does not verify on load; verifies only after the tap', async () => {
    show(Confirm, '/account/confirm?token_hash=abcdef123456&type=email');
    expect(window.location.search).toBe('');
    await act(async () => {});
    expect(h.auth.verifyOtp).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: en['account.confirm.button'] }));
    expect(await screen.findByText(en['account.confirm.success'])).toBeInTheDocument();
    expect(h.auth.verifyOtp).toHaveBeenCalledWith({ token_hash: 'abcdef123456', type: 'email' });
  });

  it('refuses a recovery link on the confirm page', () => {
    show(Confirm, '/account/confirm?token_hash=abcdef123456&type=recovery');
    expect(screen.getByRole('alert')).toHaveTextContent(en['account.confirm.error']);
    expect(screen.queryByRole('button', { name: en['account.confirm.button'] })).toBeNull();
  });
});

describe('/account/reset', () => {
  it('verifies the link on "Save password", then sets the password', async () => {
    show(Reset, '/account/reset?token_hash=abcdef123456&type=recovery');
    expect(h.auth.verifyOtp).not.toHaveBeenCalled();
    type(en['account.reset.newPassword'], 'a-new-long-password');
    fireEvent.click(screen.getByRole('button', { name: en['account.reset.submit'] }));
    expect(await screen.findByText(en['account.reset.success'])).toBeInTheDocument();
    expect(screen.getByText(en['account.reset.othersSignedOut'])).toBeInTheDocument();
    expect(h.auth.verifyOtp).toHaveBeenCalledWith({ token_hash: 'abcdef123456', type: 'recovery' });
    expect(h.auth.updateUser).toHaveBeenCalledWith({ password: 'a-new-long-password' });
  });

  it('shows "this link no longer works" for an expired link', async () => {
    h.auth.verifyOtp.mockResolvedValueOnce({
      data: {},
      error: apiError('otp_expired', 403),
    } as never);
    show(Reset, '/account/reset?token_hash=abcdef123456&type=recovery');
    type(en['account.reset.newPassword'], 'a-new-long-password');
    fireEvent.click(screen.getByRole('button', { name: en['account.reset.submit'] }));
    expect(await screen.findByText(en['account.reset.expiredTitle'])).toBeInTheDocument();
    expect(h.auth.updateUser).not.toHaveBeenCalled();
  });

  it('a missing link goes straight to the expired state', () => {
    show(Reset, '/account/reset');
    expect(screen.getByText(en['account.reset.expiredTitle'])).toBeInTheDocument();
  });
});

describe('/account/callback', () => {
  it('signs in with the code and offers "Continue to Mise" to the saved path', async () => {
    localStorage.setItem('mise.returnTo', '/dashboard');
    show(Callback, '/account/callback?code=abc');
    expect(
      await screen.findByText(en['account.google.success'].replace('{email}', 'a@example.com')),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: en['account.confirm.continue'] })).toHaveAttribute(
      'href',
      '/dashboard',
    );
    expect(h.auth.exchangeCodeForSession).toHaveBeenCalledTimes(1);
  });

  it('shows "cancelled" for access_denied without calling Supabase', async () => {
    show(Callback, '/account/callback?error=access_denied');
    expect(await screen.findByText(en['account.google.cancelled'])).toBeInTheDocument();
    expect(h.auth.exchangeCodeForSession).not.toHaveBeenCalled();
  });
});

describe('AccountStatus (header)', () => {
  it('shows "Not signed in" or the email, links to log in, and never loads supabase-js', () => {
    show(AccountStatus);
    expect(screen.getByRole('link')).toHaveTextContent(en['account.entry.signedOut']);
    expect(screen.getByRole('link')).toHaveAttribute('href', '/account/log-in');
    cleanup();
    localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify({ user: { email: 'me@example.com' } }));
    show(AccountStatus);
    expect(screen.getByRole('link')).toHaveTextContent('me@example.com');
    expect(h.createClient).not.toHaveBeenCalled();
  });
});
