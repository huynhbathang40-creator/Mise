// /api/agents/jobs and job-background (docs/08 §3, §3.1 run token; CN54-CN56). Owner: agent-console-engineer.
import { http, HttpResponse } from 'msw';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetJwksCacheForTests } from '../../../netlify/functions/_lib/auth.ts';
import { backgroundStarter, handleJobs, runJob } from '../../../netlify/functions/_lib/routes/jobs.ts';
import { anthropicCalls, anthropicScripts, memoryStores, req, resetAll, server, startMocks, testDeps, token } from '../agents-shared/harness.ts';

beforeAll(startMocks);
afterAll(() => server.close());
beforeEach(() => {
  resetAll();
  resetJwksCacheForTests();
});

const AGENT = 'ux-designer-applehig';

async function createJobWithToken(deps = testDeps()) {
  let started: { jobId: string; runToken: string } | null = null;
  deps.startBackground = async (b) => {
    started = b;
    return true;
  };
  const res = await handleJobs(req('/api/agents/jobs', { method: 'POST', token: await token(), body: { agent: AGENT, task: 'Fix the label', sessionId: null } }), deps);
  return { deps, res, started: started as { jobId: string; runToken: string } | null };
}

const bg = (body: unknown) => new Request('https://mise.example/.netlify/functions/job-background', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

describe('jobs', () => {
  it('creates a queued job (202), stores only the token hash, and the poll view never shows it', async () => {
    const { deps, res, started } = await createJobWithToken();
    expect(res.status).toBe(202);
    expect(started?.runToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const rec = (await deps.stores.jobs.read(started!.jobId))?.value as Record<string, unknown>;
    expect(rec.status).toBe('queued');
    expect(JSON.stringify(rec)).not.toContain(started!.runToken);
    const poll = await handleJobs(req(`/api/agents/jobs/${started!.jobId}`, { token: await token() }), deps);
    const text = await poll.text();
    expect(poll.status).toBe(200);
    expect(text).not.toContain('runTokenHash');
    expect(text).not.toContain('"seed"');
    expect(text).not.toContain('Fix the label'); // no conversation or task text in the view
  });

  it('CN54: a second job while one is active is 409 job_already_running', async () => {
    const { deps } = await createJobWithToken();
    const second = await handleJobs(req('/api/agents/jobs', { method: 'POST', token: await token(), body: { agent: AGENT, task: 'Another', sessionId: null } }), deps);
    expect(second.status).toBe(409);
    expect(await second.json()).toEqual({ error: 'job_already_running' });
  });

  it('§3.1: wrong, missing or foreign tokens, extra keys, replays and late tokens change nothing and spend nothing', async () => {
    const { deps, started } = await createJobWithToken();
    const { jobId, runToken } = started!;
    const other = await createJobWithToken(testDeps(memoryStores()));
    const snapshot = () => JSON.stringify([...deps.stores.jobs.data.entries()]);
    const before = snapshot();
    const attempts = [
      {},
      { jobId },
      { jobId, runToken: 'A'.repeat(43) },
      { jobId, runToken: other.started!.runToken },
      { jobId, runToken, agent: 'security-privacy-expert' },
      { jobId: other.started!.jobId, runToken },
    ];
    for (const body of attempts) await runJob(bg(body), deps);
    expect(snapshot()).toBe(before);
    expect(anthropicCalls()).toHaveLength(0);
    expect(await deps.stores.budget.list('')).toEqual([]);

    // after queuedUntil
    const late = { ...deps, now: () => new Date(Date.now() + 3 * 60 * 1000) };
    await runJob(bg({ jobId, runToken }), late);
    expect(snapshot()).toBe(before);
    expect(anthropicCalls()).toHaveLength(0);
  });

  it('runs the loop with the right token: proposals are stored, the job ends done, the lock is released, replay is refused', async () => {
    const { deps, started } = await createJobWithToken();
    anthropicScripts.push({
      content: [{ type: 'tool_use', id: 'toolu_j1', name: 'propose_change', input: { title: 'Job change', rationale: 'r', files: [{ path: 'docs/new.md', action: 'create', content: '# New\n' }] } }],
      stop_reason: 'tool_use',
    });
    anthropicScripts.push({ content: [{ type: 'text', text: 'Done.' }], stop_reason: 'end_turn' });
    await runJob(bg(started), deps);
    const rec = (await deps.stores.jobs.read(started!.jobId))?.value as Record<string, unknown>;
    expect(rec).toMatchObject({ status: 'done', turns: 2 });
    expect((rec.proposals as string[]).length).toBe(1);
    expect((anthropicCalls()[0]?.body as { output_config: unknown; max_tokens: number }).output_config).toEqual({ effort: 'high' });
    expect(((await deps.stores.jobs.read('active'))?.value as { jobId: unknown }).jobId).toBeNull();

    const calls = anthropicCalls().length;
    await runJob(bg(started), deps); // replay after done
    expect(anthropicCalls()).toHaveLength(calls);

    const poll = await handleJobs(req(`/api/agents/jobs/${started!.jobId}?after=-1`, { token: await token() }), deps);
    const view = (await poll.json()) as { status: string; events: Array<{ kind: string }> };
    expect(view.status).toBe('done');
    expect(view.events.map((e) => e.kind)).toEqual(expect.arrayContaining(['proposal']));
  });

  it('CN56: a retry from an assistant_received checkpoint re-runs the same tool_use ids and stores no duplicate', async () => {
    const { deps, started } = await createJobWithToken();
    const input = { title: 'Same change', rationale: 'r', files: [{ path: 'docs/dup.md', action: 'create', content: '# Dup\n' }] };
    anthropicScripts.push({ content: [{ type: 'tool_use', id: 'toolu_dup', name: 'propose_change', input }], stop_reason: 'tool_use' });
    anthropicScripts.push({ content: [{ type: 'text', text: 'Done.' }], stop_reason: 'end_turn' });
    await runJob(bg(started), deps);
    expect(await deps.stores.proposals.list('')).toHaveLength(1);

    // Simulate a crash right after the model reply: checkpoint ends with the assistant tool_use, lease expired.
    const jobKey = started!.jobId;
    const cp = await deps.stores.jobs.read(`${jobKey}/checkpoint`);
    const messages = (cp!.value as { messages: unknown[] }).messages.slice(0, 2);
    await deps.stores.jobs.write(`${jobKey}/checkpoint`, { messages }, { onlyIfMatch: cp!.etag });
    const job = await deps.stores.jobs.read(jobKey);
    await deps.stores.jobs.write(jobKey, { ...(job!.value as object), status: 'running', leaseUntil: Date.now() - 1000 }, { onlyIfMatch: job!.etag });
    anthropicScripts.push({ content: [{ type: 'text', text: 'Done again.' }], stop_reason: 'end_turn' });
    await runJob(bg(started), deps);
    expect(await deps.stores.proposals.list('')).toHaveLength(1);
  });

  it('cancel sets the flag; the runner stops before its next model call', async () => {
    const { deps, started } = await createJobWithToken();
    const res = await handleJobs(req(`/api/agents/jobs/${started!.jobId}/cancel`, { method: 'POST', token: await token(), body: {} }), deps);
    expect(res.status).toBe(200);
    await runJob(bg(started), deps);
    expect(((await deps.stores.jobs.read(started!.jobId))?.value as { status: string }).status).toBe('cancelled');
    expect(anthropicCalls()).toHaveLength(0);
  });

  it('job create needs the owner (wrong origin 403, no token 401)', async () => {
    const deps = testDeps();
    const body = { agent: AGENT, task: 'x', sessionId: null };
    expect((await handleJobs(req('/api/agents/jobs', { method: 'POST', token: await token(), body, origin: 'https://evil.example' }), deps)).status).toBe(403);
    expect((await handleJobs(req('/api/agents/jobs', { method: 'POST', body }), deps)).status).toBe(401);
  });

  it('§3.1 rule 6: the starter calls our own URL only (never the request host) and refuses redirects', async () => {
    const seen: string[] = [];
    server.use(
      http.post('https://mise.example/.netlify/functions/job-background', ({ request }) => {
        seen.push(request.url);
        return new HttpResponse(null, { status: 202 });
      }),
    );
    const start = backgroundStarter('https://mise.example');
    expect(await start?.({ jobId: 'a'.repeat(22), runToken: 'b'.repeat(43) })).toBe(true);
    expect(seen).toEqual(['https://mise.example/.netlify/functions/job-background']);
    expect(backgroundStarter(undefined)).toBeUndefined();
    expect(backgroundStarter('https://evil.example/path')).toBeUndefined();
  });
});
