// Shared pieces for the account routes (UX docs/ux/02 S1-S11). Not a route: the router never imports this file.
// No react-router here (build contract: only router.tsx imports it); links are plain <a href>.
import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type ReactNode,
} from 'react';
import {
  ACCOUNT_PATHS,
  MIN_PASSWORD_LENGTH,
  continueWithGoogle,
  isAuthConfigured,
  resendSignupEmail,
  sendPasswordReset,
  sanitizeReturnTo,
  setNewPassword,
  takeReturnTo,
  verifyEmailCode,
  type AuthFailure,
  type AuthResult,
} from '../../api/auth.ts';
import { useAccountText, type AccountKey } from './text.ts';

export const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const RESEND_COOLDOWN_S = 60;

/** One message per failure reason. Never says whether an account exists. */
export function failureKey(
  reason: AuthFailure,
  context: 'login' | 'signup' | 'forgot' | 'code' | 'other',
): AccountKey {
  switch (reason) {
    case 'offline':
    case 'not-configured':
      return 'account.error.offline';
    case 'invalid-credentials':
      return 'account.login.wrong';
    case 'rate-limited':
      return context === 'code' ? 'account.code.rateLimit' : 'account.login.rateLimit';
    case 'email-rate-limited':
      return context === 'forgot' ? 'account.forgot.rateLimit' : 'account.login.rateLimit';
    case 'weak-password':
      return 'account.error.passwordWeak';
    case 'same-password':
      return 'account.error.passwordWeak';
    case 'invalid-email':
      return 'account.error.emailInvalid';
    case 'invalid-link':
      return context === 'code' ? 'account.code.invalid' : 'account.confirm.error';
    case 'link-expired':
      return 'account.confirm.expired';
    case 'oauth-cancelled':
      return 'account.google.cancelled';
    case 'oauth-failed':
      return 'account.google.failed';
    case 'identity-exists':
      return 'account.google.exists';
    default:
      return 'account.error.generic';
  }
}

function subscribeOnline(cb: () => void): () => void {
  window.addEventListener('online', cb);
  window.addEventListener('offline', cb);
  return () => {
    window.removeEventListener('online', cb);
    window.removeEventListener('offline', cb);
  };
}

/** Page frame for every account route: one h1, the privacy line, offline banner, and the "not configured" state. */
export function AccountPage({ title, children }: { title: string; children: ReactNode }) {
  const { a } = useAccountText();
  const online = useSyncExternalStore(
    subscribeOnline,
    () => navigator.onLine,
    () => true,
  );
  const configured = isAuthConfigured();
  return (
    <section className="card account-page" aria-labelledby="page-title">
      <h1 id="page-title" tabIndex={-1} data-route-heading>
        {configured ? title : a('account.notConfigured.title')}
      </h1>
      {configured ? (
        <>
          {!online && (
            <p className="text-secondary" role="status">
              {a('account.offline.banner')}
            </p>
          )}
          {children}
          <p className="text-footnote">
            <span className="badge badge-privacy">{a('account.intro.privacy')}</span>
          </p>
        </>
      ) : (
        <>
          <p>{a('account.notConfigured.body')}</p>
          <p>
            <a className="btn btn-secondary" href="/">
              {a('account.notConfigured.home')}
            </a>
          </p>
        </>
      )}
    </section>
  );
}

/** Error summary (role="alert"), focused when it appears so it is read first. */
export function ErrorSummary({
  message,
  children,
}: {
  message: string | null;
  children?: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (message) ref.current?.focus();
  }, [message]);
  if (!message) return null;
  return (
    <div ref={ref} role="alert" tabIndex={-1} className="field-error account-error">
      <p>{message}</p>
      {children}
    </div>
  );
}

export function EmailField({
  id,
  value,
  onChange,
  error,
  autoComplete = 'username',
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  error?: string | null;
  autoComplete?: string;
}) {
  const { a } = useAccountText();
  const errId = `${id}-error`;
  return (
    <div className="field">
      <label className="label" htmlFor={id}>
        {a('account.login.email')}
      </label>
      <input
        id={id}
        name="email"
        className="input"
        type="email"
        inputMode="email"
        autoCapitalize="none"
        spellCheck={false}
        autoComplete={autoComplete}
        required
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errId : undefined}
      />
      {error && (
        <p id={errId} className="field-error">
          {error}
        </p>
      )}
    </div>
  );
}

export function PasswordField({
  id,
  label,
  value,
  onChange,
  autoComplete,
  hint,
  error,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  autoComplete: 'current-password' | 'new-password';
  hint?: string;
  error?: string | null;
}) {
  const { a } = useAccountText();
  const [shown, setShown] = useState(false);
  const hintId = `${id}-hint`;
  const errId = `${id}-error`;
  const describedBy =
    [hint ? hintId : null, error ? errId : null].filter(Boolean).join(' ') || undefined;
  return (
    <div className="field">
      <label className="label" htmlFor={id}>
        {label}
      </label>
      <div className="account-password">
        <input
          id={id}
          name="password"
          className="input"
          type={shown ? 'text' : 'password'}
          autoComplete={autoComplete}
          autoCapitalize="none"
          spellCheck={false}
          required
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
        />
        <button
          type="button"
          className="btn btn-secondary"
          aria-pressed={shown}
          onClick={() => setShown((s) => !s)}
        >
          {shown ? a('account.password.hide') : a('account.password.show')}
        </button>
      </div>
      {hint && (
        <p id={hintId} className="field-hint">
          {hint}
        </p>
      )}
      {error && (
        <p id={errId} className="field-error">
          {error}
        </p>
      )}
    </div>
  );
}

/** Continue with Google (UX S9). A JS button, not a form submit. */
export function GoogleButton({ primary = false }: { primary?: boolean }) {
  const { a } = useAccountText();
  const [state, setState] = useState<'idle' | 'opening' | AuthFailure>('idle');
  const onClick = async () => {
    setState('opening');
    const r = await continueWithGoogle(currentReturnTo());
    if (!r.ok) setState(r.reason);
  };
  return (
    <div className="account-google">
      <button
        type="button"
        className={primary ? 'btn btn-primary' : 'btn btn-secondary'}
        onClick={onClick}
        aria-busy={state === 'opening' || undefined}
      >
        {a('account.cta.google')}
      </button>
      <p role="status" className="text-secondary">
        {state === 'opening' ? a('account.google.opening') : ''}
      </p>
      {state !== 'idle' && state !== 'opening' && (
        <ErrorSummary message={a(failureKey(state, 'other'))} />
      )}
    </div>
  );
}

/** The return path saved before sign-in. `?returnTo=` on the account URL is honoured only from the allow list. */
export function currentReturnTo(): string {
  return new URLSearchParams(window.location.search).get('returnTo') ?? '/';
}

/** "Continue to Mise": the saved allow-listed return path, read once. */
export function ContinueLink() {
  const { a } = useAccountText();
  const [href] = useState(() => {
    const saved = takeReturnTo();
    const q = new URLSearchParams(window.location.search).get('returnTo');
    return q ? sanitizeReturnTo(q) : saved;
  });
  return (
    <a className="btn btn-primary" href={href}>
      {a('account.confirm.continue')}
    </a>
  );
}

/** Success panel with a persistent status line (no timer). */
export function Done({ message, extra }: { message: string; extra?: string | null }) {
  return (
    <div className="account-done">
      <p role="status">{message}</p>
      {extra && <p className="text-secondary">{extra}</p>}
      <p>
        <ContinueLink />
      </p>
    </div>
  );
}

function useCooldown(initial: number): [number, () => void] {
  const [left, setLeft] = useState(initial);
  useEffect(() => {
    if (left <= 0) return;
    // Updates at most every 10 s so a screen reader is not flooded (UX S4).
    const id = window.setTimeout(() => setLeft((s) => Math.max(0, s - 10)), 10_000);
    return () => window.clearTimeout(id);
  }, [left]);
  return [left, () => setLeft(RESEND_COOLDOWN_S)];
}

/** S4 "Check your email" after sign-up or forgot password, with resend and "Enter the code". */
export function CheckEmail({
  kind,
  email,
  onChangeEmail,
  justSent = true,
}: {
  kind: 'signup' | 'reset';
  email: string;
  onChangeEmail: () => void;
  /** True right after a send: the resend cooldown starts at once. */
  justSent?: boolean;
}) {
  const { a } = useAccountText();
  const [left, startCooldown] = useCooldown(justSent ? RESEND_COOLDOWN_S : 0);
  const [mode, setMode] = useState<'check' | 'code' | 'confirmed' | 'new-password'>('check');
  const [error, setError] = useState<string | null>(null);

  if (mode === 'confirmed') return <Done message={a('account.code.success.signup')} />;
  if (mode === 'new-password')
    return (
      <>
        <p role="status">{a('account.code.success.reset')}</p>
        <NewPasswordForm save={setNewPassword} />
      </>
    );
  if (mode === 'code')
    return (
      <CodeForm
        email={email}
        type={kind === 'signup' ? 'email' : 'recovery'}
        onBack={() => setMode('check')}
        onDone={() => setMode(kind === 'signup' ? 'confirmed' : 'new-password')}
      />
    );

  const resend = async () => {
    setError(null);
    const r = kind === 'signup' ? await resendSignupEmail(email) : await sendPasswordReset(email);
    if (r.ok) startCooldown();
    else setError(a(failureKey(r.reason, kind === 'reset' ? 'forgot' : 'other')));
  };

  return (
    <div className="account-check">
      <h2>{a('account.check.title')}</h2>
      <p role="status">
        {a(kind === 'signup' ? 'account.check.signup' : 'account.check.reset', { email })}
      </p>
      <p className="text-secondary">{a('account.check.otherDevice')}</p>
      <p className="text-secondary">{a('account.check.help')}</p>
      <ErrorSummary message={error} />
      <div className="account-actions">
        <button type="button" className="btn btn-primary" onClick={() => setMode('code')}>
          {a('account.check.enterCode')}
        </button>
        <button
          type="button"
          className="btn btn-secondary"
          aria-disabled={left > 0 || undefined}
          onClick={left > 0 ? undefined : resend}
        >
          {a('account.check.resend')}
        </button>
        {left > 0 && (
          <p className="text-footnote">{a('account.check.resendWait', { seconds: left })}</p>
        )}
        <button type="button" className="btn btn-secondary" onClick={onChangeEmail}>
          {a('account.check.changeEmail')}
        </button>
      </div>
    </div>
  );
}

function CodeForm({
  email,
  type,
  onBack,
  onDone,
}: {
  email: string;
  type: 'email' | 'recovery';
  onBack: () => void;
  onDone: () => void;
}) {
  const { a } = useAccountText();
  const id = useId();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const r = await verifyEmailCode(email, code, type);
    setBusy(false);
    if (r.ok) onDone();
    else setError(a(failureKey(r.reason, 'code')));
  };
  return (
    <form onSubmit={submit} noValidate className="account-form">
      <h2>{a('account.code.title')}</h2>
      <p>{a('account.code.body', { email })}</p>
      <ErrorSummary message={error} />
      <div className="field">
        <label className="label" htmlFor={id}>
          {a('account.code.label')}
        </label>
        <input
          id={id}
          className="input"
          inputMode="numeric"
          autoComplete="one-time-code"
          aria-describedby={`${id}-help`}
          aria-invalid={error ? true : undefined}
          value={code}
          onChange={(e) => setCode(e.target.value)}
        />
        <p id={`${id}-help`} className="field-hint">
          {a('account.code.help')}
        </p>
      </div>
      <button type="submit" className="btn btn-primary" aria-busy={busy || undefined}>
        {busy ? a('account.code.verifying') : a('account.code.submit')}
      </button>
      <button type="button" className="btn btn-secondary" onClick={onBack}>
        {a('account.code.back')}
      </button>
    </form>
  );
}

/** S8 "Choose a new password". `save` is setNewPassword, or (reset link) verify-then-set. */
export function NewPasswordForm({
  save,
  onExpired,
}: {
  save: (password: string) => Promise<AuthResult<{ othersSignedOut: boolean }>>;
  onExpired?: () => void;
}) {
  const { a } = useAccountText();
  const id = useId();
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [done, setDone] = useState<{ others: boolean } | null>(null);
  if (done)
    return (
      <Done
        message={a('account.reset.success')}
        extra={done.others ? a('account.reset.othersSignedOut') : null}
      />
    );
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setFieldError(null);
    if (password.length < MIN_PASSWORD_LENGTH) {
      const msg = a('account.error.passwordShort', { min: MIN_PASSWORD_LENGTH });
      setFieldError(msg);
      setError(msg);
      return;
    }
    setBusy(true);
    const r = await save(password);
    setBusy(false);
    if (r.ok) return setDone({ others: r.othersSignedOut });
    if (r.reason === 'link-expired' && onExpired) return onExpired();
    if (r.reason === 'weak-password' || r.reason === 'same-password') {
      const msg = a('account.error.passwordWeak');
      setFieldError(msg);
      setError(msg);
      return;
    }
    setError(a(r.reason === 'offline' ? 'account.error.offline' : 'account.reset.error'));
  };
  return (
    <form onSubmit={submit} noValidate className="account-form">
      <h2>{a('account.reset.title')}</h2>
      <ErrorSummary message={error} />
      <PasswordField
        id={id}
        label={a('account.reset.newPassword')}
        value={password}
        onChange={setPassword}
        autoComplete="new-password"
        hint={a('account.signup.passwordHelp', { min: MIN_PASSWORD_LENGTH })}
        error={fieldError}
      />
      <button type="submit" className="btn btn-primary" aria-busy={busy || undefined}>
        {busy ? a('account.reset.saving') : a('account.reset.submit')}
      </button>
    </form>
  );
}

/** Links between the account screens. */
export function AccountLink({
  to,
  children,
}: {
  to: keyof typeof ACCOUNT_PATHS;
  children: ReactNode;
}) {
  const keep = new URLSearchParams(window.location.search).get('returnTo');
  const href = keep
    ? `${ACCOUNT_PATHS[to]}?returnTo=${encodeURIComponent(keep)}`
    : ACCOUNT_PATHS[to];
  return <a href={href}>{children}</a>;
}
