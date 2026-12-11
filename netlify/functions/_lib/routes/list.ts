// GET /api/agents/list (docs/08 AC1.2). Owner: agent-console-engineer.
// Also the UI's role probe: 403 for everyone but the owner. Returns names, models, personalities and knowledge
// titles only: never the prompt or the knowledge text (ADR 0004; listResponseSchema is strict and a test checks it).
import { requireOwner } from '../auth.ts';
import { dailyLimit, readSpentToday } from '../budget.ts';
import { listResponseSchema } from '../../../../src/contracts/proposal.ts';
import type { ConsoleDeps } from '../console.ts';
import { monthTokens, routeLimit } from '../console.ts';
import { errorResponse, json, methodNotAllowed } from '../http.ts';
import { tokenDaysLeft } from '../github.ts';
import { listProposalIds, loadProposal } from '../proposals.ts';

export async function handleList(req: Request, deps: ConsoleDeps): Promise<Response> {
  if (req.method !== 'GET') return methodNotAllowed(['GET']);
  const owner = await requireOwner(req, 'list', { stateChanging: false });
  if (owner instanceof Response) return owner;
  const limited = await routeLimit(deps, 'agents-list', owner.sub, 60, 60);
  if (limited) return limited;

  let pending = 0;
  try {
    for (const id of await listProposalIds(deps.stores.proposals)) {
      const p = await loadProposal(deps.stores.proposals, id);
      if (p.ok && p.value.proposal.status === 'pending') pending++;
    }
  } catch {
    pending = 0;
  }
  const now = deps.now();
  const body = listResponseSchema.safeParse({
    agents: deps.agents.publicList(),
    spend: {
      todayTokens: await readSpentToday('agents', { store: deps.stores.budget, now }),
      todayBudget: dailyLimit('agents'),
      monthTokens: await monthTokens(deps),
    },
    githubTokenDaysLeft: tokenDaysLeft(now),
    pendingProposals: pending,
  });
  if (!body.success) return errorResponse(500, 'internal_error');
  return json(200, body.data);
}
