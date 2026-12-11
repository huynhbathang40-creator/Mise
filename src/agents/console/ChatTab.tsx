// Chat with one agent (streaming) and long jobs (polling). Owner: agent-console-engineer.
// Model text, thinking summaries and tool lines render as TEXT (React escaping; no dangerouslySetInnerHTML).
// No file input, no drop zone; pasting files does nothing (AC1.6, CN70).
import { useEffect, useRef, useState } from 'react';
import type { ClipboardEvent, FormEvent } from 'react';
import { cancelJob, chatTurn, createJob, pollJob } from '../../app/api/agents.ts';
import type { ConsoleError } from '../../app/api/agents.ts';
import type { AgentSummary, ChatStreamEvent, JobView } from '../../contracts/proposal.ts';
import { at } from './strings.ts';

interface Bubble {
  who: 'you' | 'agent';
  text: string;
  thinking: string;
  notes: string[];
}

export interface ChatTabProps {
  agents: AgentSummary[];
  agent: string | null;
  onPick: (name: string) => void;
  onError: (e: ConsoleError) => void;
  onSpend: () => void;
  onShowProposals: () => void;
  budgetLeft: number | null;
}

const TERMINAL = new Set(['done', 'failed', 'cancelled', 'budget_exhausted', 'cap_reached', 'refused']);

export function ChatTab({ agents, agent, onPick, onError, onSpend, onShowProposals, budgetLeft }: ChatTabProps) {
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [turn, setTurn] = useState(0);
  const [bubbles, setBubbles] = useState<Bubble[]>([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [blocked, setBlocked] = useState(budgetLeft !== null && budgetLeft <= 0);
  const [job, setJob] = useState<JobView | null>(null);
  const [lastTask, setLastTask] = useState('');
  const abort = useRef<AbortController | null>(null);
  const meta = agents.find((a) => a.name === agent) ?? null;
  // Leaving the tab or switching agent (the parent keys this component by agent) stops a running stream.
  useEffect(() => () => abort.current?.abort(), []);

  const reset = () => {
    abort.current?.abort();
    setSessionId(null);
    setTurn(0);
    setBubbles([]);
    setNotice(null);
    setJob(null);
  };

  const updateLast = (f: (b: Bubble) => Bubble) =>
    setBubbles((bs) => (bs.length === 0 ? bs : [...bs.slice(0, -1), f(bs[bs.length - 1] as Bubble)]));

  const onEvent = (ev: ChatStreamEvent) => {
    switch (ev.event) {
      case 'meta':
        setSessionId(ev.data.sessionId);
        break;
      case 'text':
        updateLast((b) => ({ ...b, text: b.text + ev.data.delta }));
        break;
      case 'thinking':
        updateLast((b) => ({ ...b, thinking: b.thinking + ev.data.text }));
        break;
      case 'tool':
        updateLast((b) => ({ ...b, notes: [...b.notes, at('agents.chat.tool', { name: ev.data.name, target: ev.data.target })] }));
        break;
      case 'proposal':
        updateLast((b) => ({ ...b, notes: [...b.notes, at('agents.chat.proposal', { title: ev.data.title, files: ev.data.paths.length })] }));
        break;
      case 'done':
        setTurn(ev.data.turn);
        if (ev.data.stopReason === 'refusal') setNotice(at('agents.chat.declined', { agent: agent ?? '' }));
        else if (ev.data.stopReason === 'continue_as_job') setNotice(at('agents.chat.continueAsJob'));
        else if (ev.data.stopReason === 'truncated') setNotice(at('agents.chat.truncated'));
        break;
      case 'error':
        if (ev.data.code === 'budget_exhausted') {
          setBlocked(true);
          setNotice(at('agents.chat.budget'));
        } else setNotice(at('agents.chat.error', { code: ev.data.code }));
        break;
      default:
        break;
    }
  };

  const send = async (e: FormEvent) => {
    e.preventDefault();
    const message = text.trim();
    if (!agent || !message || busy) return;
    setBusy(true);
    setNotice(null);
    setLastTask(message);
    setBubbles((bs) => [...bs, { who: 'you', text: message, thinking: '', notes: [] }, { who: 'agent', text: '', thinking: '', notes: [] }]);
    const controller = new AbortController();
    abort.current = controller;
    const r = await chatTurn({ agent, sessionId, expectedTurn: turn, text: message }, onEvent, controller.signal);
    setBusy(false);
    abort.current = null;
    if (r.ok) setText('');
    else {
      onError(r.error);
      const code = r.error.kind === 'rejected' || r.error.kind === 'unavailable' || r.error.kind === 'unauthorized' ? r.error.code : r.error.kind;
      if (code === 'daily_budget_used') {
        setBlocked(true);
        setNotice(at('agents.chat.budget'));
      } else if (code === 'session_outdated') setNotice(at('agents.chat.outdated'));
      else setNotice(at('agents.chat.error', { code }));
      setBubbles((bs) => bs.slice(0, -1)); // drop the empty agent bubble; the text stays in the composer
    }
    onSpend();
  };

  const startJob = async () => {
    const task = (text.trim() || lastTask).trim();
    if (!agent || !task) return;
    const r = await createJob({ agent, task, sessionId });
    if (!r.ok) {
      onError(r.error);
      setNotice(at('agents.chat.error', { code: r.error.kind === 'rejected' || r.error.kind === 'unavailable' ? r.error.code : r.error.kind }));
      return;
    }
    setJob({ id: r.data.jobId, agent, status: 'queued', createdAt: new Date().toISOString(), turns: 0, tokens: 0, proposals: [], events: [], cancelRequested: false, error: null });
  };

  // Poll a running job every 2.5 s (docs/08 §3).
  useEffect(() => {
    if (!job || TERMINAL.has(job.status)) return;
    let after = job.events.length === 0 ? -1 : (job.events[job.events.length - 1]?.n ?? -1);
    const timer = setInterval(async () => {
      const r = await pollJob(job.id, after);
      if (!r.ok) {
        onError(r.error);
        return;
      }
      const last = r.data.events[r.data.events.length - 1];
      if (last) after = last.n;
      setJob((j) => (j && j.id === r.data.id ? { ...r.data, events: [...j.events, ...r.data.events] } : j));
      if (TERMINAL.has(r.data.status)) onSpend();
    }, 2500);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- restart only when the job or its terminal state changes
  }, [job?.id, job ? TERMINAL.has(job.status) : true]);

  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    if (e.clipboardData.files.length > 0) e.preventDefault();
  };

  return (
    <div>
      <div className="field">
        <label className="label" htmlFor="chat-agent">
          {at('agents.chat.pick')}
        </label>
        <select id="chat-agent" className="input" value={agent ?? ''} onChange={(e) => onPick(e.target.value)}>
          <option value="" disabled>
            {at('agents.chat.pick')}
          </option>
          {agents.map((a) => (
            <option key={a.name} value={a.name}>
              {a.name} ({a.modelAlias})
            </option>
          ))}
        </select>
      </div>
      <ol className="chat-thread" aria-live="polite">
        {bubbles.map((b, i) => (
          <li key={i} className="card" data-who={b.who}>
            <p className="text-caption">{b.who === 'you' ? at('agents.chat.you') : `${agent ?? ''} · ${meta?.modelId ?? ''}`}</p>
            {b.thinking && (
              <details>
                <summary className="text-secondary">…</summary>
                <p className="text-secondary" style={{ whiteSpace: 'pre-wrap' }}>
                  {b.thinking}
                </p>
              </details>
            )}
            <p style={{ whiteSpace: 'pre-wrap' }}>{b.text}</p>
            {b.notes.length > 0 && (
              <ul className="text-footnote">
                {b.notes.map((n, k) => (
                  <li key={k}>{n}</li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ol>
      {notice && (
        <p className="toast" role="alert">
          {notice}
        </p>
      )}
      {job && (
        <section className="card" aria-live="polite">
          <p>{at('agents.job.status', { status: job.status, turns: job.turns, tokens: job.tokens.toLocaleString() })}</p>
          <ul className="text-footnote">
            {job.events.map((ev) => (
              <li key={ev.n} style={{ whiteSpace: 'pre-wrap' }}>
                {ev.text}
              </li>
            ))}
          </ul>
          {job.proposals.length > 0 && (
            <button className="btn btn-secondary" type="button" onClick={onShowProposals}>
              {at('agents.tab.proposals')} ({job.proposals.length})
            </button>
          )}
          {!TERMINAL.has(job.status) && !job.cancelRequested && (
            <button className="btn btn-danger" type="button" onClick={() => void cancelJob(job.id).then((r) => !r.ok && onError(r.error))}>
              {at('agents.job.cancel')}
            </button>
          )}
        </section>
      )}
      <form onSubmit={send}>
        <label className="label" htmlFor="chat-text">
          {at('agents.chat.placeholder')}
        </label>
        <textarea
          id="chat-text"
          className="input"
          rows={4}
          maxLength={8000}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onPaste={onPaste}
          disabled={!agent || blocked}
        />
        <button className="btn btn-primary" type="submit" disabled={!agent || busy || blocked || text.trim() === ''}>
          {at('agents.chat.send')}
        </button>{' '}
        {busy && (
          <button className="btn btn-secondary" type="button" onClick={() => abort.current?.abort()}>
            {at('agents.chat.stop')}
          </button>
        )}{' '}
        <button className="btn btn-secondary" type="button" onClick={() => void startJob()} disabled={!agent || busy || blocked || (job !== null && !TERMINAL.has(job.status))}>
          {at('agents.chat.asJob')}
        </button>{' '}
        <button className="btn btn-secondary" type="button" onClick={reset} disabled={busy}>
          {at('agents.chat.new')}
        </button>
      </form>
    </div>
  );
}
