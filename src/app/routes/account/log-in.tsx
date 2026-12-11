import { useEffect, useId, useState, type FormEvent } from 'react';
import { logInWithEmail, logOut, useAccount, type AuthFailure } from '../../api/auth.ts';
import {
  AccountLink,
  AccountPage,
  CheckEmail,
  Done,
  EMAIL_SHAPE,
  EmailField,
  ErrorSummary,
  GoogleButton,
  PasswordField,
  failureKey,
} from './parts.tsx';
import { useAccountText } from './text.ts';

// /account/log-in: S2 (log in), S5 (email not confirmed), S10/S11 (signed in, sign out). Owner: supabase-auth-engineer.
export default function LogInRoute() {
  const { a, t } = useAccountText();
  const account = useAccount();
  const [signedInAs, setSignedInAs] = useState<string | null>(null);
  const [signedOut, setSignedOut] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState<string | null>(null);

  let body;
  if (signedInAs) body = <Done message={a('account.status.signedIn', { email: signedInAs })} />;
  else if (unconfirmed)
    body = (
      <>
        <h2>{a('account.unconfirmed.title')}</h2>
        <p>{a('account.unconfirmed.body', { email: unconfirmed })}</p>
        <CheckEmail
          kind="signup"
          justSent={false}
          email={unconfirmed}
          onChangeEmail={() => setUnconfirmed(null)}
        />
      </>
    );
  else if (account)
    body = (
      <div className="account-me">
        <p>
          <strong>{account.email}</strong>
        </p>
        {account.method !== 'other' && (
          <p className="text-secondary">
            {a(
              account.method === 'google' ? 'account.me.method.google' : 'account.me.method.email',
            )}
          </p>
        )}
        <p>{a('account.me.stores')}</p>
        <p className="text-secondary">{a('account.me.signOutKeeps')}</p>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={async () => {
            await logOut();
            setSignedOut(true);
          }}
        >
          {a('account.me.signOut')}
        </button>
      </div>
    );
  else
    body = (
      <>
        {signedOut && <p role="status">{a('account.status.signedOut')}</p>}
        <LogInForm onSignedIn={setSignedInAs} onUnconfirmed={setUnconfirmed} />
      </>
    );

  return <AccountPage title={t('page.account.logIn.title')}>{body}</AccountPage>;
}

function LogInForm({
  onSignedIn,
  onUnconfirmed,
}: {
  onSignedIn: (email: string) => void;
  onUnconfirmed: (email: string) => void;
}) {
  const { a } = useAccountText();
  const id = useId();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [slow, setSlow] = useState(false);
  const [failure, setFailure] = useState<AuthFailure | null>(null);
  const [emailError, setEmailError] = useState<string | null>(null);

  useEffect(() => {
    if (!busy) return;
    const timer = window.setTimeout(() => setSlow(true), 8000);
    return () => window.clearTimeout(timer);
  }, [busy]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setFailure(null);
    setEmailError(null);
    const trimmed = email.trim();
    if (!EMAIL_SHAPE.test(trimmed)) {
      setEmailError(a('account.error.emailInvalid'));
      setFailure('invalid-email');
      return;
    }
    setBusy(true);
    setSlow(false);
    const r = await logInWithEmail(trimmed, password);
    setBusy(false);
    setSlow(false);
    if (r.ok) return onSignedIn(r.email);
    if (r.reason === 'email-not-confirmed') return onUnconfirmed(trimmed);
    if (r.reason === 'invalid-credentials') setPassword('');
    setFailure(r.reason);
  };

  const wrong = failure === 'invalid-credentials';
  return (
    <>
      <form onSubmit={submit} noValidate className="account-form">
        <ErrorSummary message={failure ? a(failureKey(failure, 'login')) : null} />
        <EmailField
          id={`${id}-email`}
          value={email}
          onChange={setEmail}
          error={emailError ?? (wrong ? a('account.login.wrong') : null)}
        />
        <PasswordField
          id={`${id}-password`}
          label={a('account.login.password')}
          value={password}
          onChange={setPassword}
          autoComplete="current-password"
          error={wrong ? a('account.login.wrong') : null}
        />
        <button type="submit" className="btn btn-primary" aria-busy={busy || undefined}>
          {busy ? a('account.login.loading') : a('account.login.submit')}
        </button>
        <p role="status" className="text-secondary">
          {slow ? a('account.login.slow') : ''}
        </p>
      </form>
      <p>
        <AccountLink to="forgot">{a('account.login.forgot')}</AccountLink>
      </p>
      <p>
        <AccountLink to="signUp">{a('account.cta.signup')}</AccountLink>
      </p>
      <GoogleButton />
    </>
  );
}
