import { useId, useState, type FormEvent } from 'react';
import { sendPasswordReset, type AuthFailure } from '../../api/auth.ts';
import {
  AccountLink,
  AccountPage,
  CheckEmail,
  EMAIL_SHAPE,
  EmailField,
  ErrorSummary,
  failureKey,
} from './parts.tsx';
import { useAccountText } from './text.ts';

// /account/forgot: S7, then S4 with the reset wording for every outcome. Owner: supabase-auth-engineer.
export default function ForgotRoute() {
  const { a, t } = useAccountText();
  const id = useId();
  const [email, setEmail] = useState(
    () => new URLSearchParams(window.location.search).get('email') ?? '',
  );
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<AuthFailure | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setFailure(null);
    const trimmed = email.trim();
    if (!EMAIL_SHAPE.test(trimmed)) return setFailure('invalid-email');
    setBusy(true);
    const r = await sendPasswordReset(trimmed);
    setBusy(false);
    if (r.ok) setSentTo(trimmed);
    else setFailure(r.reason);
  };

  return (
    <AccountPage title={t('page.account.forgot.title')}>
      {sentTo ? (
        <CheckEmail kind="reset" email={sentTo} onChangeEmail={() => setSentTo(null)} />
      ) : (
        <>
          <p>{a('account.forgot.body')}</p>
          <form onSubmit={submit} noValidate className="account-form">
            <ErrorSummary message={failure ? a(failureKey(failure, 'forgot')) : null} />
            <EmailField
              id={`${id}-email`}
              value={email}
              onChange={setEmail}
              error={failure === 'invalid-email' ? a('account.error.emailInvalid') : null}
            />
            <button type="submit" className="btn btn-primary" aria-busy={busy || undefined}>
              {a('account.forgot.submit')}
            </button>
          </form>
          <p>
            <AccountLink to="logIn">{a('account.reset.backToLogin')}</AccountLink>
          </p>
        </>
      )}
    </AccountPage>
  );
}
