import { useState } from 'react';
import { confirmEmailLink, readLinkToken, type AuthFailure } from '../../api/auth.ts';
import { AccountLink, AccountPage, Done, ErrorSummary, failureKey } from './parts.tsx';
import { useAccountText } from './text.ts';

// /account/confirm?token_hash=…&type=email. Verifies ONLY after a tap, never on load, so a mail scanner that opens
// the link does not use it up (docs/11 §2.4). Owner: supabase-auth-engineer.
export default function ConfirmRoute() {
  const { a, t } = useAccountText();
  const [token] = useState(() => readLinkToken(window.location.search, 'email'));
  const [state, setState] = useState<'ready' | 'busy' | 'ok' | AuthFailure>(
    token ? 'ready' : 'invalid-link',
  );

  const confirm = async () => {
    if (!token) return;
    setState('busy');
    const r = await confirmEmailLink(token);
    setState(r.ok ? 'ok' : r.reason);
  };

  let body;
  if (state === 'ok') body = <Done message={a('account.confirm.success')} />;
  else if (state === 'ready' || state === 'busy')
    body = (
      <>
        <p>{a('account.confirm.prompt')}</p>
        <p role="status" className="text-secondary">
          {state === 'busy' ? a('account.confirm.loading') : ''}
        </p>
        <button
          type="button"
          className="btn btn-primary"
          onClick={confirm}
          aria-busy={state === 'busy' || undefined}
        >
          {a('account.confirm.button')}
        </button>
      </>
    );
  else
    body = (
      <>
        <ErrorSummary message={a(failureKey(state, 'other'))} />
        <p>
          <AccountLink to="logIn">{a('account.login.title')}</AccountLink>
        </p>
        <p>
          <AccountLink to="signUp">{a('account.reset.sendNew')}</AccountLink>
        </p>
      </>
    );

  return <AccountPage title={t('page.account.confirm.title')}>{body}</AccountPage>;
}
