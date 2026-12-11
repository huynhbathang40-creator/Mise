import { useEffect, useState } from 'react';
import { completeOAuthCallback, type AuthFailure } from '../../api/auth.ts';
import {
  AccountLink,
  AccountPage,
  Done,
  ErrorSummary,
  GoogleButton,
  failureKey,
} from './parts.tsx';
import { useAccountText } from './text.ts';

// /account/callback: Google returns here with ?code= (PKCE, same browser) or ?error=. Owner: supabase-auth-engineer.
// The service worker must never cache or fall back on this route (PW1, T8).
type State =
  | { kind: 'working' }
  | { kind: 'ok'; email: string }
  | { kind: 'failed'; reason: AuthFailure; code?: string };

// The exchange runs once per page load, even under StrictMode's double effect (the code is single-use).
let pending: ReturnType<typeof completeOAuthCallback> | null = null;

export default function CallbackRoute() {
  const { a, t } = useAccountText();
  const [state, setState] = useState<State>({ kind: 'working' });

  useEffect(() => {
    let live = true;
    pending ??= completeOAuthCallback(window.location.search);
    pending.then((r) => {
      if (!live) return;
      setState(
        r.ok ? { kind: 'ok', email: r.email } : { kind: 'failed', reason: r.reason, code: r.code },
      );
    });
    return () => {
      live = false;
    };
  }, []);

  return (
    <AccountPage title={t('page.account.callback.title')}>
      {state.kind === 'working' && <p role="status">{a('account.callback.working')}</p>}
      {state.kind === 'ok' && (
        <Done message={a('account.google.success', { email: state.email })} />
      )}
      {state.kind === 'failed' && (
        <>
          <ErrorSummary message={a(failureKey(state.reason, 'other'))}>
            {state.code && (
              <p className="text-caption">{a('account.google.code', { code: state.code })}</p>
            )}
          </ErrorSummary>
          <GoogleButton primary />
          <p>
            <AccountLink to="logIn">{a('account.cta.login')}</AccountLink>
          </p>
          <p>
            <a href="/">{a('account.cta.notNow')}</a>
          </p>
        </>
      )}
    </AccountPage>
  );
}

/** Test hook. */
export function resetCallbackForTests(): void {
  pending = null;
}
