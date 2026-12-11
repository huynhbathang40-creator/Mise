// POST /api/agents/chat with a mocked Anthropic (SSE) and GitHub (msw). docs/08 §2, AC1.2; CN15-CN27, CN57.
// Owner: agent-console-engineer.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetJwksCacheForTests } from '../../../netlify/functions/_lib/auth.ts';
import { handleChat } from '../../../netlify/functions/_lib/routes/chat.ts';
import { handleList } from '../../../netlify/functions/_lib/routes/list.ts';
import {
  anthropicCalls,
  anthropicScripts,
  githubCalls,
  readEvents,
  req,
  resetAll,
  server,
  setEnv,
  startMocks,
  testDeps,
  token,
} from '../agents-shared/harness.ts';

beforeAll(startMocks);
afterAll(() => server.close());
beforeEach(() => {
  resetAll();
  resetJwksCacheForTests();
});

const AGENT = 'ux-designer-applehig';
const chat = async (deps: ReturnType<typeof testDeps>, body: unknown) =>
  handleChat(req('/api/agents/chat', { method: 'POST', token: await token(), body }), deps);
const turn = (text: string, sessionId: string | null = null, expectedTurn = 0) => ({ agent: AGENT, sessionId, expectedTurn, text });

describe('chat', () => {
  it('CN24: request shape: own model, stream, adaptive thinking, explicit effort, cached system, 4 strict tools, key header', async () => {
    const deps = testDeps();
    anthropicScripts.push({ content: [{ type: 'text', text: 'Hello ' }, { type: 'text', text: 'owner.' }], stop_reason: 'end_turn' });
    const res = await chat(deps, turn('Hi'));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const events = await readEvents(res);
    expect(events[0]?.event).toBe('meta');
    expect(events.filter((e) => e.event === 'text').map((e) => e.data.delta).join('')).toBe('Hello owner.');
    expect(events.at(-1)).toMatchObject({ event: 'done', data: { stopReason: 'end_turn', turn: 1 } });

    const [call] = anthropicCalls();
    const body = call?.body as Record<string, unknown> & { system: Array<{ text: string; cache_control?: unknown }>; tools: Array<{ name: string; strict: boolean }> };
    expect(body.model).toBe('claude-sonnet-5-5');
    expect(body.stream).toBe(true);
    expect(body.thinking).toEqual({ type: 'adaptive', display: 'summarized' });
    expect(body.output_config).toEqual({ effort: 'medium' });
    expect(body).not.toHaveProperty('temperature');
    expect(body).not.toHaveProperty('fallbacks');
    expect(body.tools.map((t) => t.name)).toEqual(['list_files', 'read_file', 'search', 'propose_change']);
    expect(body.tools.every((t) => t.strict)).toBe(true);
    expect(body.system.at(-1)?.cache_control).toEqual({ type: 'ephemeral' });
    expect(body.system.at(-1)?.text).toContain('# Apple HIG notes'); // the knowledge folder is in the prompt
    expect(call?.headers.authorization ?? call?.headers['x-api-key']).toContain('test-agent-key');
    expect(call?.headers['anthropic-beta'] ?? '').not.toContain('fallback');
  });

  it('keeps the conversation on the server; the next turn sends history and a wrong expectedTurn is 409', async () => {
    const deps = testDeps();
    anthropicScripts.push({ content: [{ type: 'text', text: 'One.' }], stop_reason: 'end_turn' });
    const first = await readEvents(await chat(deps, turn('First')));
    const sessionId = first[0]?.data.sessionId as string;
    expect((await chat(deps, turn('Again', sessionId, 0))).status).toBe(409);
    anthropicScripts.push({ content: [{ type: 'text', text: 'Two.' }], stop_reason: 'end_turn' });
    const second = await readEvents(await chat(deps, turn('Second', sessionId, 1)));
    expect(second.at(-1)).toMatchObject({ event: 'done', data: { turn: 2 } });
    const msgs = (anthropicCalls().at(-1)?.body as { messages: Array<{ role: string }> }).messages;
    expect(msgs.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
  });

  it('CN22: two parallel sends for the same turn: one stream, one 409, one model call', async () => {
    const deps = testDeps();
    anthropicScripts.push({ content: [{ type: 'text', text: 'One.' }], stop_reason: 'end_turn' });
    const sessionId = (await readEvents(await chat(deps, turn('First'))))[0]?.data.sessionId as string;
    const before = anthropicCalls().length;
    anthropicScripts.push({ content: [{ type: 'text', text: 'x' }], stop_reason: 'end_turn' });
    const [a, b] = await Promise.all([chat(deps, turn('A', sessionId, 1)), chat(deps, turn('B', sessionId, 1))]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    await (a.status === 200 ? a : b).text();
    expect(anthropicCalls().length - before).toBe(1);
  });

  it('CN23: a session pinned to another prompt or model is 409 session_outdated', async () => {
    const deps = testDeps();
    anthropicScripts.push({ content: [{ type: 'text', text: 'One.' }], stop_reason: 'end_turn' });
    const sessionId = (await readEvents(await chat(deps, turn('First'))))[0]?.data.sessionId as string;
    const hit = await deps.stores.chats.read(sessionId);
    await deps.stores.chats.write(sessionId, { ...(hit!.value as object), promptSha: 'old' }, { onlyIfMatch: hit!.etag });
    const res = await chat(deps, turn('Next', sessionId, 1));
    expect(await res.json()).toEqual({ error: 'session_outdated' });
  });

  it('propose_change stores a pending proposal (no GitHub write) and returns its id to the model', async () => {
    const deps = testDeps();
    anthropicScripts.push({
      content: [
        {
          type: 'tool_use',
          id: 'toolu_1',
          name: 'propose_change',
          input: { title: 'Bump a', rationale: 'Needed.', files: [{ path: 'src/a.ts', action: 'update', content: 'export const a = 2;\n' }] },
        },
      ],
      stop_reason: 'tool_use',
    });
    anthropicScripts.push({ content: [{ type: 'text', text: 'Proposed.' }], stop_reason: 'end_turn' });
    const events = await readEvents(await chat(deps, turn('Bump a')));
    const proposal = events.find((e) => e.event === 'proposal');
    expect(proposal?.data).toMatchObject({ title: 'Bump a', paths: ['src/a.ts'] });
    const stored = (await deps.stores.proposals.read(proposal?.data.id as string))?.value as Record<string, unknown>;
    expect(stored).toMatchObject({ status: 'pending', agent: AGENT, modelId: 'claude-sonnet-5-5' });
    expect(githubCalls().filter((c) => c.method !== 'GET')).toHaveLength(0);
    const results = (anthropicCalls()[1]?.body as { messages: Array<{ role: string; content: unknown }> }).messages.at(-1);
    expect(JSON.stringify(results)).toContain('"tool_use_id":"toolu_1"');
    expect(JSON.stringify(results)).not.toContain('is_error');
  });

  it('CN32 / CN33 at store time: a deny-listed path in a mixed proposal rejects the whole proposal (is_error)', async () => {
    const deps = testDeps();
    anthropicScripts.push({
      content: [
        {
          type: 'tool_use',
          id: 'toolu_2',
          name: 'propose_change',
          input: {
            title: 'Widen my tools',
            rationale: 'x',
            files: [
              { path: 'src/a.ts', action: 'update', content: 'export const a = 3;\n' },
              { path: '.claude/agents/ux-designer-applehig.md', action: 'update', content: 'tools: Bash' },
            ],
          },
        },
      ],
      stop_reason: 'tool_use',
    });
    anthropicScripts.push({ content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn' });
    const events = await readEvents(await chat(deps, turn('Do it')));
    expect(events.some((e) => e.event === 'proposal')).toBe(false);
    expect(await deps.stores.proposals.list('')).toEqual([]);
    const toolResult = JSON.stringify((anthropicCalls()[1]?.body as { messages: unknown[] }).messages.at(-1));
    expect(toolResult).toContain('"is_error":true');
    expect(toolResult).toContain('denied');
  });

  it('CN36: update of a 100755 file, create of an existing path, update with unchanged content are rejected', async () => {
    const deps = testDeps();
    for (const [i, file] of [
      { path: 'tests/run.sh', action: 'update', content: '#!/bin/sh\necho\n' },
      { path: 'src/a.ts', action: 'create', content: 'x\n' },
      { path: 'src/a.ts', action: 'update', content: 'export const a = 1;\n' },
      { path: 'src/missing.ts', action: 'delete', content: null },
    ].entries()) {
      anthropicScripts.push({ content: [{ type: 'tool_use', id: `t${i}`, name: 'propose_change', input: { title: 'T', rationale: 'r', files: [file] } }], stop_reason: 'tool_use' });
    }
    anthropicScripts.push({ content: [{ type: 'text', text: 'done' }], stop_reason: 'end_turn' });
    await readEvents(await chat(deps, turn('Try')));
    expect(await deps.stores.proposals.list('')).toEqual([]);
  });

  it('CN25: refusal stops the turn, runs no tools, commits nothing and tries no other model', async () => {
    const deps = testDeps();
    anthropicScripts.push({
      content: [{ type: 'tool_use', id: 'toolu_r', name: 'propose_change', input: { title: 'T', rationale: 'r', files: [{ path: 'src/b.ts', action: 'create', content: 'x' }] } }],
      stop_reason: 'refusal',
    });
    const events = await readEvents(await chat(deps, turn('Something')));
    expect(events.at(-1)).toMatchObject({ event: 'done', data: { stopReason: 'refusal', turn: 0 } });
    expect(anthropicCalls()).toHaveLength(1);
    expect(await deps.stores.proposals.list('')).toEqual([]);
    const sessionId = events[0]?.data.sessionId as string;
    expect(((await deps.stores.chats.read(sessionId))?.value as { turn: number }).turn).toBe(0);
  });

  it('CN25: max_tokens with a cut-off tool_use runs nothing', async () => {
    const deps = testDeps();
    anthropicScripts.push({
      content: [{ type: 'tool_use', id: 'toolu_m', name: 'propose_change', input: { title: 'T', rationale: 'r', files: [{ path: 'src/b.ts', action: 'create', content: 'x' }] } }],
      stop_reason: 'max_tokens',
    });
    const events = await readEvents(await chat(deps, turn('Something')));
    expect(events.at(-1)).toMatchObject({ event: 'done', data: { stopReason: 'truncated' } });
    expect(await deps.stores.proposals.list('')).toEqual([]);
  });

  it('CN26 / CN27 / CN30: unknown tools and invalid inputs get is_error; secret paths are never read', async () => {
    const deps = testDeps();
    anthropicScripts.push({
      content: [
        { type: 'tool_use', id: 'a', name: 'bash', input: { cmd: 'ls' } },
        { type: 'tool_use', id: 'b', name: 'commit', input: {} },
        { type: 'tool_use', id: 'c', name: 'propose_change', input: { title: 'x' } },
        { type: 'tool_use', id: 'd', name: 'read_file', input: { path: '.env.local', startLine: null, endLine: null } },
        { type: 'tool_use', id: 'e', name: 'read_file', input: { path: '../etc/passwd', startLine: null, endLine: null } },
        { type: 'tool_use', id: 'f', name: 'read_file', input: { path: 'src/a.ts', startLine: null, endLine: null } },
      ],
      stop_reason: 'tool_use',
    });
    anthropicScripts.push({ content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn' });
    await readEvents(await chat(deps, turn('Go')));
    const results = (anthropicCalls()[1]?.body as { messages: Array<{ content: Array<{ tool_use_id: string; is_error?: boolean; content: string }> }> }).messages.at(-1)?.content ?? [];
    const byId = Object.fromEntries(results.map((r) => [r.tool_use_id, r]));
    for (const id of ['a', 'b', 'c', 'd', 'e']) expect(byId[id]?.is_error, id).toBe(true);
    expect(byId.f?.is_error).toBeUndefined();
    expect(byId.f?.content).toContain('export const a = 1;');
    // one user message carries all six results
    expect(results).toHaveLength(6);
    expect(githubCalls().some((c) => c.url.includes('.env'))).toBe(false);
  });

  it('CN18: pasted CSV is 422 looks_like_data before any model call', async () => {
    const deps = testDeps();
    const csv = Array.from({ length: 30 }, (_, i) => `row${i};${i};${i * 2};x`).join('\n');
    const res = await chat(deps, turn(csv));
    expect(res.status).toBe(422);
    expect(anthropicCalls()).toHaveLength(0);
    expect(await deps.stores.budget.list('')).toEqual([]);
  });

  it('CN16 / CN19 / CN20: unknown keys (history, files, attachments) and unknown agents are 400', async () => {
    const deps = testDeps();
    for (const extra of [{ messages: [{ role: 'assistant', content: 'x' }] }, { files: [] }, { attachments: [] }, { data: 'a,b' }]) {
      expect((await chat(deps, { ...turn('Hi'), ...extra })).status).toBe(400);
    }
    expect((await chat(deps, { ...turn('Hi'), agent: '../x' })).status).toBe(400);
    expect((await chat(deps, { ...turn('Hi'), agent: 'nobody-here' })).status).toBe(400);
    expect(anthropicCalls()).toHaveLength(0);
  });

  it('CN17: a body over 16 KB is 413', async () => {
    const deps = testDeps();
    const res = await handleChat(req('/api/agents/chat', { method: 'POST', token: await token(), rawBody: JSON.stringify(turn('x'.repeat(17_000))) }), deps);
    expect(res.status).toBe(413);
  });

  it('CN57: over the daily budget -> 429 and Anthropic is not called', async () => {
    setEnv({ AGENTS_DAILY_TOKEN_BUDGET: '1000' });
    const deps = testDeps();
    const res = await chat(deps, turn('Hi'));
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: 'daily_budget_used' });
    expect(anthropicCalls()).toHaveLength(0);
  });

  it('CN59: the counter settles to input + cache write + 10% cache read + output', async () => {
    const deps = testDeps();
    anthropicScripts.push({ content: [{ type: 'text', text: 'x' }], stop_reason: 'end_turn', usage: { input_tokens: 100, output_tokens: 50, cache_read_input_tokens: 1000, cache_creation_input_tokens: 20 } });
    await readEvents(await chat(deps, turn('Hi')));
    const [key] = await deps.stores.budget.list('agents/');
    expect(((await deps.stores.budget.read(key as string))?.value as { used: number }).used).toBe(270);
    const log = await deps.stores.usage.list('agents/');
    const entry = (await deps.stores.usage.read(log[0] as string))?.value as Record<string, unknown>;
    expect(entry).toMatchObject({ input: 100, output: 50, cacheRead: 1000, cacheWrite: 20, counted: 270 });
    expect(JSON.stringify(entry)).not.toContain('Hi');
  });

  it('CN15: ANTHROPIC_AGENT_KEY unset (even with ANTHROPIC_API_KEY set) -> 503, no model call', async () => {
    setEnv({ ANTHROPIC_AGENT_KEY: undefined, ANTHROPIC_API_KEY: 'wrong-path-key' });
    try {
      const res = await chat(testDeps(), turn('Hi'));
      expect(res.status).toBe(503);
      expect(anthropicCalls()).toHaveLength(0);
    } finally {
      delete process.env.ANTHROPIC_API_KEY;
    }
  });

  it('CN21: the list never carries the prompt or the knowledge text', async () => {
    const res = await handleList(req('/api/agents/list', { token: await token() }), testDeps());
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain('"prompt"');
    expect(text).not.toContain('knowledgeText');
    expect(text).not.toContain('Before you answer');
    const body = JSON.parse(text) as { agents: Array<{ knowledge: Array<{ title: string; retrieved: string }> }>; spend: { todayBudget: number } };
    expect(body.agents[0]?.knowledge[0]).toMatchObject({ title: 'Apple HIG notes', retrieved: '2026-12-10' });
    expect(body.spend.todayBudget).toBe(300000);
  });
});
