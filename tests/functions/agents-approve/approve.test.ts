// POST /api/agents/approve with a mocked GitHub (msw). ADR 0005, docs/08 AC1.2; CN42-CN53. Owner: agent-console-engineer.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetJwksCacheForTests } from '../../../netlify/functions/_lib/auth.ts';
import { handleApprove } from '../../../netlify/functions/_lib/routes/approve.ts';
import {
  OWNER,
  filesAtMain,
  gh,
  githubCalls,
  memoryStores,
  otherPush,
  req,
  resetAll,
  seedProposal,
  server,
  startMocks,
  supabaseCalls,
  testDeps,
  token,
} from '../agents-shared/harness.ts';

beforeAll(startMocks);
afterAll(() => server.close());
beforeEach(() => {
  resetAll();
  resetJwksCacheForTests();
});

const approve = async (deps: ReturnType<typeof testDeps>, body: unknown, o: { origin?: string | null; method?: string } = {}) =>
  handleApprove(req('/api/agents/approve', { method: o.method ?? 'POST', token: await token(), body, ...(o.origin !== undefined ? { origin: o.origin } : {}) }), deps);
const record = async (deps: ReturnType<typeof testDeps>, id: string) => (await deps.stores.proposals.read(id))?.value as Record<string, unknown>;
const writes = () => githubCalls().filter((c) => c.method !== 'GET');

describe('Approve', () => {
  it('CN51 / CN53: one atomic commit on main with the exact shape, then recorded; a second Approve is 409', async () => {
    const deps = testDeps();
    const files = [
      { path: 'src/a.ts', action: 'update' as const, content: 'export const a = 2;\n' },
      { path: 'docs/x.md', action: 'delete' as const, content: null },
      { path: 'src/new.ts', action: 'create' as const, content: 'xin chào\n' },
    ];
    const { id, baseSha } = await seedProposal(deps.stores, files);
    const res = await approve(deps, { proposalId: id, expectedBaseSha: baseSha, acknowledgedFlags: false });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { status: string; commitSha: string; rollback: string[] };
    expect(body.status).toBe('committed');
    expect(body.rollback.length).toBeGreaterThan(0);

    const main = filesAtMain();
    expect(main['src/a.ts']?.content).toBe('export const a = 2;\n');
    expect(main['docs/x.md']).toBeUndefined();
    expect(main['src/new.ts']?.content).toBe('xin chào\n');
    expect(gh.patches).toEqual([{ sha: body.commitSha, force: false }]);

    const tree = githubCalls().find((c) => c.method === 'POST' && c.url.endsWith('/git/trees'))?.body as {
      base_tree: string;
      tree: Array<{ path: string; mode: string; type: string; sha: string | null }>;
    };
    expect(tree.tree.every((e) => e.mode === '100644' && e.type === 'blob')).toBe(true);
    expect(tree.tree.find((e) => e.path === 'docs/x.md')?.sha).toBeNull();
    const commit = githubCalls().find((c) => c.method === 'POST' && c.url.endsWith('/git/commits'))?.body as { message: string; parents: string[] };
    expect(commit.parents).toEqual([baseSha]);
    expect(commit.message).toBe(`agent(ux-designer-applehig): Fix the label\n\nProposal ${id}, approved in /agents.`);
    expect(commit.message).not.toMatch(/claude|opus|sonnet|haiku/i);

    const stored = await record(deps, id);
    expect(stored).toMatchObject({ status: 'committed', commitSha: body.commitSha, approverSub: OWNER });
    expect(typeof stored.committedAt).toBe('string');

    const again = await approve(deps, { proposalId: id, expectedBaseSha: baseSha, acknowledgedFlags: false });
    expect(again.status).toBe(409);
    expect(await again.json()).toEqual({ error: 'committed' });
  });

  it('CN45: main moved before Approve -> stale; GitHub sees only GET ref and nothing is written', async () => {
    const deps = testDeps();
    const { id, baseSha } = await seedProposal(deps.stores, [{ path: 'src/a.ts', action: 'update', content: 'x\n' }]);
    otherPush();
    const before = gh.main;
    const res = await approve(deps, { proposalId: id, expectedBaseSha: baseSha, acknowledgedFlags: false });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'stale' });
    expect(githubCalls().map((c) => `${c.method} ${new URL(c.url).pathname}`)).toEqual(['GET /repos/o/r/git/ref/heads/main']);
    expect(gh.main).toBe(before);
    expect((await record(deps, id)).status).toBe('stale');
  });

  it('CN47: someone pushes between our commit and the PATCH -> 422 -> stale, exactly one PATCH, force false', async () => {
    const deps = testDeps();
    const { id, baseSha } = await seedProposal(deps.stores, [{ path: 'src/a.ts', action: 'update', content: 'v3\n' }]);
    gh.pushBeforePatch = true;
    const res = await approve(deps, { proposalId: id, expectedBaseSha: baseSha, acknowledgedFlags: false });
    expect(res.status).toBe(409);
    expect(gh.patches).toHaveLength(1);
    expect(gh.patches[0]?.force).toBe(false);
    expect(filesAtMain()['src/a.ts']?.content).toBe('export const a = 1;\n');
    expect(filesAtMain()['docs/other.md']?.content).toBe('other\n');
    expect((await record(deps, id)).status).toBe('stale');
  });

  it('CN48: PATCH applied but the response is lost -> reconciled by reading the ref -> committed, one PATCH', async () => {
    const deps = testDeps();
    const { id, baseSha } = await seedProposal(deps.stores, [{ path: 'src/a.ts', action: 'update', content: 'v4\n' }]);
    gh.patchTimesOutButApplies = true;
    const res = await approve(deps, { proposalId: id, expectedBaseSha: baseSha, acknowledgedFlags: false });
    expect(res.status).toBe(200);
    expect(gh.patches).toHaveLength(1);
    const stored = await record(deps, id);
    expect(stored.status).toBe('committed');
    expect(stored.commitSha).toBe(stored.pendingCommitSha);
  });

  it('CN46: two concurrent Approves -> exactly one reaches the commit, the other gets 409', async () => {
    const deps = testDeps();
    const { id, baseSha } = await seedProposal(deps.stores, [{ path: 'src/a.ts', action: 'update', content: 'v5\n' }]);
    const body = { proposalId: id, expectedBaseSha: baseSha, acknowledgedFlags: false };
    const [a, b] = await Promise.all([approve(deps, body), approve(deps, body)]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect(gh.patches).toHaveLength(1);
    expect(githubCalls().filter((c) => c.method === 'POST' && c.url.endsWith('/git/commits'))).toHaveLength(1);
  });

  it('CN43: Approve on stale, rejected or approving is 409 and GitHub sees nothing', async () => {
    const deps = testDeps();
    for (const extra of [{ status: 'stale' }, { status: 'rejected' }, { status: 'approving', approvingSince: new Date().toISOString() }]) {
      const { id, baseSha } = await seedProposal(deps.stores, [{ path: 'src/a.ts', action: 'update', content: 'y\n' }], extra);
      const res = await approve(deps, { proposalId: id, expectedBaseSha: baseSha, acknowledgedFlags: false });
      expect(res.status).toBe(409);
    }
    expect(githubCalls()).toHaveLength(0);
  });

  it('CN44: expectedBaseSha different from the proposal base is 409 base_mismatch', async () => {
    const deps = testDeps();
    const { id } = await seedProposal(deps.stores, [{ path: 'src/a.ts', action: 'update', content: 'y\n' }]);
    const res = await approve(deps, { proposalId: id, expectedBaseSha: 'f'.repeat(40), acknowledgedFlags: false });
    expect(await res.json()).toEqual({ error: 'base_mismatch' });
    expect(githubCalls()).toHaveLength(0);
  });

  it('CN50: a stored proposal edited to a deny-listed path (or with a changed content hash) is rejected, no GitHub write', async () => {
    const deps = testDeps();
    const { id, baseSha } = await seedProposal(deps.stores, [{ path: 'src/a.ts', action: 'update', content: 'y\n' }]);
    const hit = await deps.stores.proposals.read(id);
    const tampered = structuredClone(hit!.value) as { files: Array<{ path: string }> };
    (tampered.files[0] as { path: string }).path = 'netlify/functions/agents-approve.mts';
    await deps.stores.proposals.write(id, tampered, { onlyIfMatch: hit!.etag });
    const res = await approve(deps, { proposalId: id, expectedBaseSha: baseSha, acknowledgedFlags: false });
    expect(res.status).toBe(422);
    expect((await record(deps, id)).status).toBe('rejected');
    expect(writes()).toHaveLength(0);

    const second = await seedProposal(deps.stores, [{ path: 'src/a.ts', action: 'update', content: 'y\n' }]);
    const hit2 = await deps.stores.proposals.read(second.id);
    const changed = structuredClone(hit2!.value) as { files: Array<{ content: string }> };
    (changed.files[0] as { content: string }).content = 'z\n';
    await deps.stores.proposals.write(second.id, changed, { onlyIfMatch: hit2!.etag });
    expect((await approve(deps, { proposalId: second.id, expectedBaseSha: baseSha, acknowledgedFlags: false })).status).toBe(422);
    expect(writes()).toHaveLength(0);
  });

  it('CN38: a title naming a model is refused at Approve too', async () => {
    const deps = testDeps();
    const { id, baseSha } = await seedProposal(deps.stores, [{ path: 'src/a.ts', action: 'update', content: 'y\n' }], { title: 'Tuned by Sonnet' });
    expect((await approve(deps, { proposalId: id, expectedBaseSha: baseSha, acknowledgedFlags: false })).status).toBe(422);
    expect(writes()).toHaveLength(0);
  });

  it('flagged lines need acknowledgedFlags', async () => {
    const deps = testDeps();
    const { id, baseSha } = await seedProposal(deps.stores, [{ path: 'docs/y.md', action: 'create', content: 'call fetch() here\n' }], {
      screening: { blocked: [], flags: [{ path: 'docs/y.md', line: 1, rule: 'network' }] },
    });
    const res = await approve(deps, { proposalId: id, expectedBaseSha: baseSha, acknowledgedFlags: false });
    expect(await res.json()).toEqual({ error: 'flags_not_acknowledged' });
    expect(githubCalls()).toHaveLength(0);
    expect((await approve(deps, { proposalId: id, expectedBaseSha: baseSha, acknowledgedFlags: true })).status).toBe(200);
  });

  it('CN52: GitHub 401 puts the proposal back to pending with github_token_invalid', async () => {
    const deps = testDeps();
    const { id, baseSha } = await seedProposal(deps.stores, [{ path: 'src/a.ts', action: 'update', content: 'y\n' }]);
    gh.refStatus = 401;
    const res = await approve(deps, { proposalId: id, expectedBaseSha: baseSha, acknowledgedFlags: false });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'github_token_invalid' });
    expect((await record(deps, id)).status).toBe('pending');
  });

  it('CN42: GET is 405; a wrong Origin is 403 before any lookup', async () => {
    const deps = testDeps(memoryStores());
    expect((await approve(deps, undefined, { method: 'GET' })).status).toBe(405);
    const res = await approve(deps, { proposalId: 'a'.repeat(22), expectedBaseSha: 'b'.repeat(40), acknowledgedFlags: false }, { origin: 'https://evil.example' });
    expect(res.status).toBe(403);
    expect(supabaseCalls()).toHaveLength(0);
    expect(githubCalls()).toHaveLength(0);
  });

  it('strict body: unknown keys (files, data) are 400', async () => {
    const deps = testDeps();
    const res = await approve(deps, { proposalId: 'a'.repeat(22), expectedBaseSha: 'b'.repeat(40), acknowledgedFlags: false, files: [] });
    expect(res.status).toBe(400);
  });
});
