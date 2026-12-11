// GET /api/agents/proposals, GET /api/agents/proposals/:id, POST /api/agents/proposals/:id/reject (docs/08 AC1.2).
// Owner: agent-console-engineer. No route here accepts file content from the browser: proposals are created only by
// the `propose_change` tool on the server.
import { requireOwner } from '../auth.ts';
import {
  PROPOSAL_LIST_MAX,
  PROPOSAL_VIEW_BASE_MAX_BYTES,
  PROPOSAL_VIEW_BASE_TOTAL_BYTES,
  emptyBodySchema,
  proposalIdSchema,
  proposalListResponseSchema,
  proposalStatusSchema,
  proposalSummarySchema,
  proposalViewSchema,
} from '../../../../src/contracts/proposal.ts';
import type { Proposal, ProposalSummary } from '../../../../src/contracts/proposal.ts';
import type { ConsoleDeps } from '../console.ts';
import { routeLimit, routeParts } from '../console.ts';
import { errorResponse, json, methodNotAllowed, readJsonBody } from '../http.ts';
import { getBlobText, getTreeAt, reconcile } from '../github.ts';
import type { LoadedProposal } from '../proposals.ts';
import { STUCK_APPROVING_MS, listProposalIds, loadProposal, revalidate, updateProposal, withStatus } from '../proposals.ts';

export const PREFIX = '/api/agents/proposals';

/**
 * A proposal stuck in `approving` for more than 2 minutes (the Function died mid-Approve) is reconciled by reading
 * the ref once (AC1.2 Approve step 8): = pendingCommitSha -> committed; = baseSha -> pending; else stale. Never PATCHes.
 */
export async function settleStuck(deps: ConsoleDeps, loaded: LoadedProposal, sub: string): Promise<LoadedProposal> {
  const p = loaded.proposal;
  if (p.status !== 'approving' || !p.approvingSince) return loaded;
  if (deps.now().getTime() - Date.parse(p.approvingSince) < STUCK_APPROVING_MS) return loaded;
  const outcome = await reconcile(deps.github(), p.pendingCommitSha, p.baseSha);
  const patch =
    outcome.status === 'committed'
      ? withStatus(p, 'committed', { commitSha: outcome.commitSha, committedAt: deps.now().toISOString(), approverSub: sub })
      : outcome.status === 'stale'
        ? withStatus(p, 'stale', { reason: 'main moved: re-run the agent' })
        : withStatus(p, 'pending');
  await updateProposal(deps.stores.proposals, loaded, patch);
  const again = await loadProposal(deps.stores.proposals, p.id);
  return again.ok ? again.value : loaded;
}

function summary(p: Proposal): ProposalSummary {
  return proposalSummarySchema.parse({
    id: p.id,
    status: p.status,
    agent: p.agent,
    title: p.title,
    createdAt: p.createdAt,
    fileCount: p.files.length,
    flagCount: p.screening.flags.length,
  });
}

async function view(deps: ConsoleDeps, p: Proposal): Promise<unknown> {
  // Base content of each path at baseSha, read server-side with the PAT (the browser's CSP allows only 'self').
  const base = new Map<string, string | null>();
  try {
    const tree = (await getTreeAt(deps.github(), p.baseSha)).entries;
    // Caps (architect finding 4): a base file over the per-file cap, or past the total, is left out (null) and the
    // diff shows the proposed content only; the proposed content itself is always within the proposal caps.
    let total = 0;
    for (const f of p.files) {
      const entry = tree.find((e) => e.path === f.path && e.type === 'blob');
      const text = entry ? await getBlobText(deps.github(), entry.sha) : null;
      const size = text === null ? 0 : Buffer.byteLength(text, 'utf8');
      const fits = text !== null && size <= PROPOSAL_VIEW_BASE_MAX_BYTES && total + size <= PROPOSAL_VIEW_BASE_TOTAL_BYTES;
      if (fits) total += size;
      base.set(f.path, fits ? text : null);
    }
  } catch {
    /* base unavailable: the diff shows the proposed content only, and Approve still re-checks everything */
  }
  const check = revalidate(p);
  return proposalViewSchema.parse({
    id: p.id,
    status: p.status,
    agent: p.agent,
    modelId: p.modelId,
    title: p.title,
    rationale: p.rationale,
    baseSha: p.baseSha,
    createdAt: p.createdAt,
    files: p.files.map((f) => ({ path: f.path, action: f.action, content: f.content, baseContent: base.get(f.path) ?? null, bytes: f.bytes })),
    flags: check.flags,
    problems: check.problems.slice(0, 100).map((x) => x.slice(0, 500)),
    usage: p.usage,
    commitSha: p.commitSha ?? null,
    reason: p.reason ?? null,
  });
}

export async function handleProposals(req: Request, deps: ConsoleDeps): Promise<Response> {
  const parts = routeParts(req, PREFIX);
  if (parts === null || parts.length > 2) return errorResponse(404, 'not_found');
  const [id, action] = parts;
  const isReject = action === 'reject';
  if (action !== undefined && !isReject) return errorResponse(404, 'not_found');
  if (isReject ? req.method !== 'POST' : req.method !== 'GET') return methodNotAllowed(isReject ? ['POST'] : ['GET']);

  const owner = await requireOwner(req, 'proposals', { stateChanging: isReject });
  if (owner instanceof Response) return owner;
  const limited = await routeLimit(deps, 'agents-proposals', owner.sub, 60, 60);
  if (limited) return limited;
  if (id !== undefined && !proposalIdSchema.safeParse(id).success) return errorResponse(404, 'not_found');

  try {
    if (id === undefined) {
      const wanted = new URL(req.url).searchParams.get('status');
      const status = wanted === null ? null : proposalStatusSchema.safeParse(wanted);
      if (status !== null && !status.success) return errorResponse(400, 'invalid_request');
      const out: ProposalSummary[] = [];
      for (const key of await listProposalIds(deps.stores.proposals)) {
        const p = await loadProposal(deps.stores.proposals, key);
        if (!p.ok) continue;
        if (status === null || p.value.proposal.status === status.data) out.push(summary(p.value.proposal));
      }
      out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      return json(200, proposalListResponseSchema.parse({ proposals: out.slice(0, PROPOSAL_LIST_MAX) }));
    }

    if (isReject) {
      const body = await readJsonBody(req, emptyBodySchema, 256);
      if (!body.ok) return body.response;
    }
    const loaded = await loadProposal(deps.stores.proposals, id);
    if (!loaded.ok) return errorResponse(loaded.reason === 'not_found' ? 404 : 409, loaded.reason === 'not_found' ? 'not_found' : 'invalid_proposal');
    const current = await settleStuck(deps, loaded.value, owner.sub);

    if (!isReject) return json(200, await view(deps, current.proposal));

    if (current.proposal.status !== 'pending') return errorResponse(409, current.proposal.status);
    const ok = await updateProposal(deps.stores.proposals, current, withStatus(current.proposal, 'rejected', { reason: 'rejected by the owner' }));
    return ok ? json(200, { status: 'rejected' }) : errorResponse(409, 'conflict');
  } catch {
    return errorResponse(503, 'unavailable');
  }
}
