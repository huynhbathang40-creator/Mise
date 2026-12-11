// The /agents gate (docs/08 AC1.8, UX flow 2). Owner: agent-console-engineer.
// Renders NOTHING of the console before the server says yes: GET /api/agents/list is the role probe.
//   checking -> signed out (no session, local check) | console (200) | not available (403) | session ended (401)
//   | can't check (network, 5xx, 503; never shown as "denied").
// The console code is a separate chunk loaded with import() only after a 200. The UI is a convenience; the server
// checks the token, the owner pin and the role on every request.
import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { continueWithGoogle, logInWithEmail, logOut } from '../app/api/auth.ts';
import { listAgents } from '../app/api/agents.ts';
import type { ConsoleError } from '../app/api/agents.ts';
import type { ListResponse } from '../contracts/proposal.ts';
import { at } from './strings.ts';

const Console = lazy(() => import('./console/Console.tsx'));

type GateState =
  | { kind: 'checking' }
  | { kind: 'signed-out'; message?: string }
  | { kind: 'console'; list: ListResponse }
  | { kind: 'denied' }
  | { kind: 'ended' }
  | { kind: 'cant-check'; closed: boolean };

function stateFor(error: ConsoleError): GateState {
  switch (error.kind) {
    case 'signed-out':
      return { kind: 'signed-out' };
    case 'unauthorized':
      return { kind: 'ended' };
    case 'forbidden':
      return { kind: 'denied' };
    case 'unavailable':
      return { kind: 'cant-check', closed: error.code === 'console_not_configured' };
    default:
      return { kind: 'cant-check', closed: false };
  }
}

function Heading({ text }: { text: string }) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => ref.current?.focus(), [text]);
  return (
    <h1 ref={ref} tabIndex={-1}>
      {text}
    </h1>
  );
}

function SignIn({ onDone, message }: { onDone: () => void; message?: string }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(message ?? null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const r = await logInWithEmail(email, password);
    setBusy(false);
    setPassword('');
    if (r.ok) onDone();
    else setError(at('agents.signin.failed', { reason: r.reason }));
  };
  return (
    <section className="card" aria-labelledby="gate-title">
      <div id="gate-title">
        <Heading text={at('agents.signin.title')} />
      </div>
      <form onSubmit={submit} noValidate>
        <div className="field">
          <label className="label" htmlFor="owner-email">
            {at('agents.signin.email')}
          </label>
          <input id="owner-email" className="input" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </div>
        <div className="field">
          <label className="label" htmlFor="owner-password">
            {at('agents.signin.password')}
          </label>
          <input
            id="owner-password"
            className="input"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </div>
        {error && (
          <p className="field-error" role="alert">
            {error}
          </p>
        )}
        <button className="btn btn-primary" type="submit" disabled={busy}>
          {at('agents.signin.submit')}
        </button>{' '}
        <button className="btn btn-secondary" type="button" onClick={() => void continueWithGoogle()}>
          {at('agents.signin.google')}
        </button>
      </form>
      <p>
        <a href="/">{at('agents.back')}</a>
      </p>
    </section>
  );
}

export function Gate() {
  const [state, setState] = useState<GateState>({ kind: 'checking' });
  const probe = useCallback(() => {
    void listAgents().then((r) => setState(r.ok ? { kind: 'console', list: r.data } : stateFor(r.error)));
  }, []);
  const check = useCallback(() => {
    setState({ kind: 'checking' });
    probe();
  }, [probe]);
  useEffect(probe, [probe]);

  const signOut = async () => {
    await logOut();
    setState({ kind: 'signed-out' });
  };
  // Mid-session: any 403 drops the console state; any 401 shows the sign-in again (docs/08 AC1.8).
  const onAuthLost = useCallback((error: ConsoleError) => setState(stateFor(error)), []);

  return (
    <main id="main">
      {state.kind === 'checking' && (
        <section className="card" aria-busy="true">
          <p role="status">{at('agents.checking')}</p>
        </section>
      )}
      {state.kind === 'signed-out' && <SignIn onDone={() => void check()} {...(state.message ? { message: state.message } : {})} />}
      {state.kind === 'ended' && (
        <>
          <section className="card">
            <Heading text={at('agents.ended.title')} />
            <p>{at('agents.ended.body')}</p>
          </section>
          <SignIn onDone={() => void check()} />
        </>
      )}
      {state.kind === 'denied' && (
        <section className="card">
          <Heading text={at('agents.denied.title')} />
          <p>{at('agents.denied.body')}</p>
          <p>
            <a className="btn btn-secondary" href="/">
              {at('agents.back')}
            </a>{' '}
            <button className="btn btn-secondary" type="button" onClick={() => void signOut()}>
              {at('agents.signout')}
            </button>
          </p>
        </section>
      )}
      {state.kind === 'cant-check' && (
        <section className="card">
          <Heading text={at('agents.cantcheck.title')} />
          {state.closed && <p>{at('agents.cantcheck.closed')}</p>}
          <button className="btn btn-primary" type="button" onClick={() => void check()}>
            {at('agents.retry')}
          </button>
        </section>
      )}
      {state.kind === 'console' && (
        <Suspense
          fallback={
            <section className="card" aria-busy="true">
              <p role="status">{at('agents.checking')}</p>
            </section>
          }
        >
          <Console initial={state.list} onAuthLost={onAuthLost} onSignOut={() => void signOut()} />
        </Suspense>
      )}
    </main>
  );
}
