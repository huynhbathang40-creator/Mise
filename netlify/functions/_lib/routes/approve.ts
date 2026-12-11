// POST /api/agents/approve (D2, D3, ADR 0005, docs/08 §4 and AC1.2 Approve steps 1-9). Owner: agent-console-engineer.
// One atomic Git Data API commit straight to main; re-runs EVERY check on the server; a moved main makes the proposal
// `stale` (no rebuild); exactly one request can get past the `approving` claim (CN46).
import { requireOwner } from '../auth.ts';
import { approveRequestSchema } from '../../../../src/contracts/proposal.ts';
import type { ConsoleDeps } from '../console.ts';
import { routeLimit } from '../console.ts';
import { errorResponse, json, methodNotAllowed, readJsonBody } from '../http.ts';
import { commitAtomic, reconcile } from '../github.ts';
import type { Gh } from '../github.ts';
import { commitMessage, loadProposal, revalidate, updateProposal, withStatus } from '../proposals.ts';
import type { LoadedProposal } from '../proposals.ts';
import { settleStuck } from './proposals.ts';

export const ROLLBACK_HELP = [
  'Bad deploy live: Netlify > Deploys > the previous production deploy > Publish deploy (instant rollback).',
  'Then put main back: make a revert commit through the same review (or in Claude Code), so the next push does not publish it again.',
  'Build failed: nothing was published, but main holds the commit; revert it the same way.',
  'A denied path is broken (Functions, build, dependencies): fix it in Claude Code; the console cannot touch it.',
];

export async function handleApprove(req: Request, deps: ConsoleDeps): Promise<Response> {
  if (req.method !== 'POST') return methodNotAllowed(['POST']);
  // 1. Origin, token, pin, role, live session and a login within 12 h.
  const owner = await requireOwner(req, 'approve', { stateChanging: true, freshLogin: true });
  if (owner instanceof Response) return owner;
  const limited = await routeLimit(deps, 'agents-approve', owner.sub, 20, 3600, true);
  if (limited) return limited;
  const body = await readJsonBody(req, approveRequestSchema, 1024);
  if (!body.ok) return body.response;
  const { proposalId, expectedBaseSha, acknowledgedFlags } = body.data;

  let gh: Gh;
  try {
    gh = deps.github();
  } catch {
    return errorResponse(503, 'console_not_configured');
  }
  const store = deps.stores.proposals;

  // 2. Load (strong) and check status and the base the owner saw.
  let loaded: LoadedProposal;
  try {
    const hit = await loadProposal(store, proposalId);
    if (!hit.ok) {
      if (hit.reason === 'not_found') return errorResponse(404, 'not_found');
      // Tampered or damaged record: never commit it; mark it rejected when we can.
      if (hit.etag !== undefined && typeof hit.raw === 'object' && hit.raw !== null) {
        await store.write(proposalId, { ...(hit.raw as object), status: 'rejected', reason: 'revalidation_failed' }, { onlyIfMatch: hit.etag });
      }
      return errorResponse(422, 'revalidation_failed');
    }
    loaded = await settleStuck(deps, hit.value, owner.sub);
  } catch {
    return errorResponse(503, 'store_unavailable');
  }
  const p = loaded.proposal;
  if (p.status !== 'pending') return errorResponse(409, p.status);
  if (expectedBaseSha !== p.baseSha) return errorResponse(409, 'base_mismatch');

  // 3. Re-validate from scratch: schema, paths, caps, hashes, screening, title.
  const check = revalidate(p);
  if (check.problems.length > 0) {
    await updateProposal(store, loaded, withStatus(p, 'rejected', { reason: 'revalidation_failed' })).catch(() => false);
    return errorResponse(422, 'revalidation_failed');
  }
  if (check.flags.length > 0 && !acknowledgedFlags) return errorResponse(409, 'flags_not_acknowledged');

  // 4. Claim: pending -> approving with onlyIfMatch. A double click or a second tab loses here.
  const claimed = await updateProposal(store, loaded, withStatus(p, 'approving', { approvingSince: deps.now().toISOString() })).catch(() => false);
  if (!claimed) return errorResponse(409, 'already_approving');
  const reload = async (): Promise<LoadedProposal | null> => {
    const r = await loadProposal(store, proposalId).catch(() => null);
    return r && r.ok ? r.value : null;
  };
  let current = await reload();
  if (current === null) return errorResponse(503, 'store_unavailable');

  // 5-7. ref check (stale), blobs -> tree -> commit -> record pendingCommitSha -> one PATCH force:false.
  const files = p.files.map((f) => ({ path: f.path, content: f.content }));
  const outcome = await commitAtomic(gh, files, commitMessage(p), p.baseSha, async (sha) => {
    const ok = await updateProposal(store, current as LoadedProposal, { pendingCommitSha: sha }).catch(() => false);
    if (ok) current = await reload();
    return ok && current !== null;
  });
  const latest = (await reload()) ?? current;

  if (outcome.status === 'stale' && p.pendingCommitSha !== undefined) {
    // main moved: if it moved to the commit an earlier attempt recorded (its PATCH landed late), that attempt did land.
    const again = await reconcile(gh, p.pendingCommitSha, p.baseSha);
    if (again.status === 'committed') {
      await updateProposal(store, latest, withStatus(p, 'committed', { commitSha: again.commitSha, committedAt: deps.now().toISOString(), approverSub: owner.sub }));
      return json(200, { status: 'committed', commitSha: again.commitSha, rollback: ROLLBACK_HELP });
    }
  }

  if (outcome.status === 'committed') {
    await updateProposal(
      store,
      latest,
      withStatus(p, 'committed', { commitSha: outcome.commitSha, committedAt: deps.now().toISOString(), approverSub: owner.sub }),
    ).catch(() => false);
    console.log(JSON.stringify({ event: 'agents_approve', outcome: 'committed', proposal: p.id }));
    return json(200, { status: 'committed', commitSha: outcome.commitSha, rollback: ROLLBACK_HELP });
  }
  if (outcome.status === 'stale') {
    await updateProposal(store, latest, withStatus(p, 'stale', { reason: 'main moved: re-run the agent' })).catch(() => false);
    console.log(JSON.stringify({ event: 'agents_approve', outcome: 'stale', proposal: p.id }));
    return errorResponse(409, 'stale');
  }
  await updateProposal(store, latest, withStatus(p, 'pending')).catch(() => false);
  console.log(JSON.stringify({ event: 'agents_approve', outcome: outcome.code, proposal: p.id }));
  return errorResponse(503, outcome.code);
}
