// Proposals: list with status words, detail with diffs, Approve (confirm sheet) and Reject. Owner: agent-console-engineer.
// The button disables on the first click; the server still makes the decision (claim with CAS, stale check, every
// check re-run). Results: committed (commit link + rollback help), stale, fresh login needed, token invalid.
import { useCallback, useEffect, useState } from 'react';
import { approveProposal, getProposal, listProposals, rejectProposal } from '../../app/api/agents.ts';
import type { ConsoleError } from '../../app/api/agents.ts';
import type { ProposalSummary, ProposalView } from '../../contracts/proposal.ts';
import { at } from './strings.ts';
import { DiffView } from './DiffView.tsx';

const STATUS_ICON: Record<string, string> = { pending: '○', approving: '◐', committed: '✓', stale: '↻', rejected: '✕' };

function Status({ status }: { status: ProposalSummary['status'] }) {
  return (
    <span className="chip">
      <span aria-hidden="true">{STATUS_ICON[status]}</span> {at(`agents.status.${status}`)}
    </span>
  );
}

function codeOf(e: ConsoleError): string {
  return e.kind === 'rejected' || e.kind === 'unavailable' || e.kind === 'unauthorized' ? e.code : e.kind;
}

export function ProposalsTab({ onError, onChanged }: { onError: (e: ConsoleError) => void; onChanged: () => void }) {
  const [items, setItems] = useState<ProposalSummary[] | null>(null);
  const [open, setOpen] = useState<ProposalView | null>(null);
  const [ack, setAck] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [working, setWorking] = useState(false);
  const [result, setResult] = useState<{ text: string; rollback?: string[] } | null>(null);

  const [version, setVersion] = useState(0);
  const load = useCallback(() => setVersion((v) => v + 1), []);
  useEffect(() => {
    let live = true;
    void listProposals().then((r) => {
      if (!live) return;
      if (r.ok) setItems(r.data.proposals);
      else onError(r.error);
    });
    return () => {
      live = false;
    };
  }, [version, onError]);

  // `keepResult`: the reload after Approve must not clear the outcome it just set (finding F3, docs/09).
  const show = async (id: string, keepResult = false) => {
    if (!keepResult) setResult(null);
    setAck(false);
    setConfirming(false);
    const r = await getProposal(id);
    if (r.ok) setOpen(r.data);
    else onError(r.error);
  };

  const approve = async () => {
    if (!open || working) return;
    setWorking(true);
    setConfirming(false);
    const r = await approveProposal({ proposalId: open.id, expectedBaseSha: open.baseSha, acknowledgedFlags: ack });
    setWorking(false);
    if (r.ok) {
      setResult({ text: at('agents.proposals.committed', { sha: r.data.commitSha.slice(0, 7) }), rollback: r.data.rollback });
    } else {
      const code = codeOf(r.error);
      if (code !== 'fresh_login_required') onError(r.error);
      setResult({
        text:
          code === 'stale'
            ? at('agents.proposals.stale')
            : code === 'fresh_login_required'
              ? at('agents.proposals.freshLogin')
              : code === 'github_token_invalid'
                ? at('agents.proposals.tokenInvalid')
                : at('agents.proposals.failed', { code }),
      });
    }
    await show(open.id, true).catch(() => undefined);
    load();
    onChanged();
  };

  const reject = async () => {
    if (!open || working) return;
    setWorking(true);
    const r = await rejectProposal(open.id);
    setWorking(false);
    if (!r.ok) onError(r.error);
    await show(open.id);
    load();
    onChanged();
  };

  if (open) {
    const flagged = new Map<string, Set<number>>();
    for (const f of open.flags) {
      if (!flagged.has(f.path)) flagged.set(f.path, new Set());
      flagged.get(f.path)?.add(f.line);
    }
    const canApprove = open.status === 'pending' && open.problems.length === 0 && (open.flags.length === 0 || ack) && !working;
    return (
      <div>
        <button className="btn btn-secondary" type="button" onClick={() => setOpen(null)}>
          {at('agents.proposals.back')}
        </button>
        <h2>{open.title}</h2>
        <p>
          <Status status={open.status} /> {open.agent}
          {open.modelId ? ` · ${open.modelId}` : ''} · {at('agents.proposals.files', { count: open.files.length })}
        </p>
        <h3>{at('agents.proposals.rationale')}</h3>
        <p style={{ whiteSpace: 'pre-wrap' }}>{open.rationale}</p>
        {open.problems.length > 0 && (
          <div className="card" role="alert">
            <p>{at('agents.proposals.problems')}</p>
            <ul>
              {open.problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          </div>
        )}
        {open.reason && <p className="text-secondary">{open.reason}</p>}
        <ul>
          {open.files.map((f) => (
            <li key={f.path}>
              <code>{f.path}</code> ({f.action})
            </li>
          ))}
        </ul>
        {open.files.map((f) => (
          <DiffView key={f.path} file={f} flaggedLines={flagged.get(f.path) ?? new Set()} />
        ))}
        {result && (
          <div className="card" role="status">
            <p>{result.text}</p>
            {result.rollback && (
              <>
                <p>{at('agents.proposals.rollback')}</p>
                <ul>
                  {result.rollback.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </>
            )}
          </div>
        )}
        {open.status === 'pending' && (
          <div className="glass-bar">
            {open.flags.length > 0 && (
              <label>
                <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} /> {at('agents.proposals.ack')} (
                {at('agents.proposals.flags', { count: open.flags.length })})
              </label>
            )}
            {!confirming ? (
              <>
                <button className="btn btn-primary" type="button" disabled={!canApprove} onClick={() => setConfirming(true)}>
                  {at('agents.proposals.approve')}
                </button>{' '}
                <button className="btn btn-danger" type="button" disabled={working} onClick={() => void reject()}>
                  {at('agents.proposals.reject')}
                </button>
              </>
            ) : (
              <div role="dialog" aria-modal="false" aria-labelledby="confirm-text" className="glass-sheet">
                <p id="confirm-text">{at('agents.proposals.confirm', { n: open.files.length })}</p>
                <button className="btn btn-primary" type="button" disabled={!canApprove} onClick={() => void approve()}>
                  {at('agents.proposals.confirmYes')}
                </button>{' '}
                <button className="btn btn-secondary" type="button" onClick={() => setConfirming(false)}>
                  {at('agents.proposals.cancel')}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  if (items === null) return <p role="status">{at('agents.checking')}</p>;
  if (items.length === 0) return <p>{at('agents.proposals.empty')}</p>;
  return (
    <ul aria-label={at('agents.tab.proposals')}>
      {items.map((p) => (
        <li key={p.id} className="card">
          <button className="btn btn-secondary" type="button" onClick={() => void show(p.id)}>
            {p.title}
          </button>
          <p>
            <Status status={p.status} /> {p.agent} · {at('agents.proposals.files', { count: p.fileCount })}
            {p.flagCount > 0 ? ` · ${at('agents.proposals.flags', { count: p.flagCount })}` : ''}
          </p>
        </li>
      ))}
    </ul>
  );
}
