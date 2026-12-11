// GET/POST /api/agents/proposals (docs/08 AC1.2; CN21, CN43, CN49). Owner: agent-console-engineer.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetJwksCacheForTests } from '../../../netlify/functions/_lib/auth.ts';
import { handleProposals } from '../../../netlify/functions/_lib/routes/proposals.ts';
import { gh, req, resetAll, seedProposal, server, startMocks, supabase, supabaseCalls, testDeps, token } from '../agents-shared/harness.ts';

beforeAll(startMocks);
afterAll(() => server.close());
beforeEach(() => {
  resetAll();
  resetJwksCacheForTests();
});

describe('proposals', () => {
  it('lists summaries (no content, no rationale) and filters by status', async () => {
    const deps = testDeps();
    await seedProposal(deps.stores, [{ path: 'src/a.ts', action: 'update', content: 'SECRET-LOOKING CONTENT\n' }]);
    await seedProposal(deps.stores, [{ path: 'docs/x.md', action: 'delete', content: null }], { status: 'rejected' });
    const res = await handleProposals(req('/api/agents/proposals', { token: await token() }), deps);
    const text = await res.text();
    expect(res.status).toBe(200);
    expect(text).not.toContain('SECRET-LOOKING');
    expect(text).not.toContain('Because.');
    expect((JSON.parse(text) as { proposals: unknown[] }).proposals).toHaveLength(2);
    const pending = await handleProposals(req('/api/agents/proposals?status=pending', { token: await token() }), deps);
    expect(((await pending.json()) as { proposals: unknown[] }).proposals).toHaveLength(1);
    expect(supabaseCalls().some((c) => c.url.endsWith('/auth/v1/user'))).toBe(false);
  });

  it('the view carries base content at baseSha for the diff, and re-runs the checks', async () => {
    const deps = testDeps();
    const { id } = await seedProposal(deps.stores, [{ path: 'src/a.ts', action: 'update', content: 'export const a = 2;\n' }]);
    const res = await handleProposals(req(`/api/agents/proposals/${id}`, { token: await token() }), deps);
    const view = (await res.json()) as { files: Array<{ baseContent: string; content: string }>; problems: string[] };
    expect(view.files[0]).toMatchObject({ baseContent: 'export const a = 1;\n', content: 'export const a = 2;\n' });
    expect(view.problems).toEqual([]);
  });

  it('reject is state-changing (session checked) and only from pending', async () => {
    const deps = testDeps();
    const { id } = await seedProposal(deps.stores, [{ path: 'src/a.ts', action: 'update', content: 'y\n' }]);
    supabase.userStatus = 403;
    expect((await handleProposals(req(`/api/agents/proposals/${id}/reject`, { method: 'POST', token: await token(), body: {} }), deps)).status).toBe(401);
    supabase.userStatus = 200;
    expect((await handleProposals(req(`/api/agents/proposals/${id}/reject`, { method: 'POST', token: await token(), body: {} }), deps)).status).toBe(200);
    expect((await handleProposals(req(`/api/agents/proposals/${id}/reject`, { method: 'POST', token: await token(), body: {} }), deps)).status).toBe(409);
  });

  it('CN49: a proposal stuck in approving is reconciled on view (ref still at base -> pending)', async () => {
    const deps = testDeps();
    const { id } = await seedProposal(deps.stores, [{ path: 'src/a.ts', action: 'update', content: 'y\n' }], {
      status: 'approving',
      approvingSince: new Date(Date.now() - 5 * 60 * 1000).toISOString(),
      pendingCommitSha: 'c'.repeat(40),
    });
    expect(gh.main).toBeTruthy();
    const res = await handleProposals(req(`/api/agents/proposals/${id}`, { token: await token() }), deps);
    expect(((await res.json()) as { status: string }).status).toBe('pending');
  });

  it('a non-owner role gets 403 and no data', async () => {
    const deps = testDeps();
    await seedProposal(deps.stores, [{ path: 'src/a.ts', action: 'update', content: 'y\n' }]);
    supabase.role = 'user';
    const res = await handleProposals(req('/api/agents/proposals', { token: await token() }), deps);
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'forbidden' });
  });
});
