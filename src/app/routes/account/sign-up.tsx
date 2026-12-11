import { useId, useState, type FormEvent } from 'react';
import { MIN_PASSWORD_LENGTH, signUpWithEmail, type AuthFailure } from '../../api/auth.ts';
import {
  AccountLink,
  AccountPage,
  CheckEmail,
  EMAIL_SHAPE,
  EmailField,
  ErrorSummary,
  GoogleButton,
  PasswordField,
  failureKey,
} from './parts.tsx';
import { useAccountText } from './text.ts';

// /account/sign-up: S1 intro + S3 (sign up) + S4 (check your email). Owner: supabase-auth-engineer.
// The same S4 is shown for a new and an already-registered email (anti-enumeration).
export default function SignUpRoute() {
  const { a, t } = useAccountText();
  const [sentTo, setSentTo] = useState<string | null>(null);
  return (
    <AccountPage title={t('page.account.signUp.title')}>
      {sentTo ? (
        <CheckEmail kind="signup" email={sentTo} onChangeEmail={() => setSentTo(null)} />
      ) : (
        <>
          <p>{a('account.intro.honest')}</p>
          <GoogleButton primary />
          <SignUpForm onSent={setSentTo} />
          <p>
            <AccountLink to="logIn">{a('account.signup.haveAccount')}</AccountLink>
          </p>
        </>
      )}
    </AccountPage>
  );
}

function SignUpForm({ onSent }: { onSent: (email: string) => void }) {
  const { a } = useAccountText();
  const id = useId();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<AuthFailure | null>(null);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setFailure(null);
    setEmailError(null);
    setPasswordError(null);
    const trimmed = email.trim();
    const badEmail = !EMAIL_SHAPE.test(trimmed);
    const shortPw = password.length < MIN_PASSWORD_LENGTH;
    if (badEmail) setEmailError(a('account.error.emailInvalid'));
    if (shortPw) setPasswordError(a('account.error.passwordShort', { min: MIN_PASSWORD_LENGTH }));
    if (badEmail || shortPw) {
      setFailure(badEmail ? 'invalid-email' : 'weak-password');
      return;
    }
    setBusy(true);
    const r = await signUpWithEmail(trimmed, password);
    setBusy(false);
    if (r.ok) return onSent(trimmed);
    if (r.reason === 'weak-password') setPasswordError(a('account.error.passwordWeak'));
    if (r.reason === 'invalid-email') setEmailError(a('account.error.emailInvalid'));
    setFailure(r.reason);
  };

  const summary =
    failure === 'weak-password' && passwordError
      ? passwordError
      : failure
        ? a(failureKey(failure, 'signup'))
        : null;
  return (
    <form onSubmit={submit} noValidate className="account-form">
      <ErrorSummary message={summary} />
      <EmailField
        id={`${id}-email`}
        value={email}
        onChange={setEmail}
        error={emailError}
        autoComplete="email"
      />
      <PasswordField
        id={`${id}-password`}
        label={a('account.login.password')}
        value={password}
        onChange={setPassword}
        autoComplete="new-password"
        hint={a('account.signup.passwordHelp', { min: MIN_PASSWORD_LENGTH })}
        error={passwordError}
      />
      <button type="submit" className="btn btn-primary" aria-busy={busy || undefined}>
        {busy ? a('account.signup.loading') : a('account.signup.submit')}
      </button>
    </form>
  );
}
