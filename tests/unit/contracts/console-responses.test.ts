// Console response caps and the chat stream event schema (architect finding 4; build contract §1 follow-up).
// Owner: agent-console-engineer.
import { describe, expect, it } from 'vitest';
import {
  AGENTS_MAX,
  CHAT_DELTA_MAX,
  JOB_EVENTS_PAGE,
  PROPOSAL_LIST_MAX,
  PROPOSAL_VIEW_BASE_MAX_BYTES,
  agentSummarySchema,
  approveResponseSchema,
  chatStreamEventSchema,
  jobViewSchema,
  listResponseSchema,
  proposalListResponseSchema,
  proposalViewSchema,
} from '../../../src/contracts/proposal.ts';
import { ROLLBACK_HELP } from '../../../netlify/functions/_lib/routes/approve.ts';
import { parseSse } from '../../../src/app/api/agents.ts';

const PID = 'A'.repeat(22);
const SHA = 'a'.repeat(40);
const NOW = '2026-12-11T10:00:00.000Z';

const agent = {
  name: 'agent-console-engineer',
  description: 'd',
  personality: 'p',
  modelAlias: 'opus',
  modelId: 'claude-opus-5-5',
  skills: ['team-handoff'],
  promptSha: 'f'.repeat(64),
  promptTokensEstimate: 100,
  knowledge: [{ path: 'knowledge/x/docs/a.md', bytes: 10, title: null, retrieved: null }],
};

const view = {
  id: PID,
  status: 'pending',
  agent: 'agent-console-engineer',
  modelId: 'claude-opus-5-5',
  title: 'Fix a typo',
  rationale: 'why',
  baseSha: SHA,
  createdAt: NOW,
  files: [{ path: 'docs/x.md', action: 'update', content: 'new', baseContent: 'old', bytes: 3 }],
  flags: [],
  problems: [],
  usage: { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
  commitSha: null,
  reason: null,
};

describe('chat stream events (zod)', () => {
  const good = [
    { event: 'meta', data: { sessionId: 'S'.repeat(22), turn: 0, modelId: 'claude-opus-5-5', promptSha: 'abc' } },
    { event: 'thinking', data: { text: 't' } },
    { event: 'text', data: { delta: 'hello' } },
    { event: 'tool', data: { name: 'read_file', target: 'src/a.ts' } },
    { event: 'proposal', data: { id: PID, title: 'Fix a typo', paths: ['docs/x.md'], flags: 0 } },
    { event: 'usage', data: { input: 1, output: 2, cacheRead: 3, cacheWrite: 4 } },
    { event: 'done', data: { stopReason: 'end_turn', turn: 1 } },
    { event: 'error', data: { code: 'budget_exhausted' } },
  ];
  it.each(good)('accepts $event', (ev) => {
    expect(chatStreamEventSchema.safeParse(ev).success).toBe(true);
  });

  it.each([
    ['unknown event', { event: 'html', data: { x: 1 } }],
    ['extra key', { event: 'text', data: { delta: 'a', html: '<b>' } }],
    ['oversized delta', { event: 'text', data: { delta: 'x'.repeat(CHAT_DELTA_MAX + 1) } }],
    ['oversized tool target', { event: 'tool', data: { name: 'search', target: 'x'.repeat(513) } }],
    ['bad proposal id', { event: 'proposal', data: { id: 'x', title: 'T', paths: ['docs/x.md'], flags: 0 } }],
    ['proposal path with ..', { event: 'proposal', data: { id: PID, title: 'T', paths: ['../x'], flags: 0 } }],
    ['negative usage', { event: 'usage', data: { input: -1, output: 0, cacheRead: 0, cacheWrite: 0 } }],
    ['long error code', { event: 'error', data: { code: 'e'.repeat(65) } }],
  ])('rejects %s', (_n, ev) => {
    expect(chatStreamEventSchema.safeParse(ev).success).toBe(false);
  });

  it('the browser drops events that fail the schema and keeps the rest', () => {
    const big = 'x'.repeat(CHAT_DELTA_MAX + 1);
    const { events } = parseSse(
      `event: text\ndata: {"delta":"${big}"}\n\nevent: nope\ndata: {}\n\nevent: text\ndata: {"delta":"ok"}\n\n`,
    );
    expect(events).toEqual([{ event: 'text', data: { delta: 'ok' } }]);
  });
});

describe('response caps', () => {
  it('a normal list, view, job and approve answer pass', () => {
    expect(listResponseSchema.safeParse({ agents: [agent], spend: { todayTokens: 0, todayBudget: 300000, monthTokens: 0 }, githubTokenDaysLeft: 30, pendingProposals: 1 }).success).toBe(true);
    expect(proposalViewSchema.safeParse(view).success).toBe(true);
    expect(approveResponseSchema.safeParse({ status: 'committed', commitSha: SHA, rollback: ROLLBACK_HELP }).success).toBe(true);
  });

  it('agent summaries are bounded', () => {
    expect(agentSummarySchema.safeParse({ ...agent, description: 'x'.repeat(2001) }).success).toBe(false);
    expect(agentSummarySchema.safeParse({ ...agent, skills: Array.from({ length: 65 }, (_, i) => `s${i}`) }).success).toBe(false);
    expect(agentSummarySchema.safeParse({ ...agent, knowledge: Array(201).fill(agent.knowledge[0]) }).success).toBe(false);
    const many = Array(AGENTS_MAX + 1).fill(agent);
    expect(listResponseSchema.safeParse({ agents: many, spend: { todayTokens: 0, todayBudget: 1, monthTokens: 0 }, githubTokenDaysLeft: null, pendingProposals: 0 }).success).toBe(false);
  });

  it('the proposal view is bounded per field and in total base content', () => {
    expect(proposalViewSchema.safeParse({ ...view, rationale: 'x'.repeat(4001) }).success).toBe(false);
    expect(proposalViewSchema.safeParse({ ...view, problems: Array(101).fill('p') }).success).toBe(false);
    expect(proposalViewSchema.safeParse({ ...view, reason: 'x'.repeat(501) }).success).toBe(false);
    const file = (i: number) => ({ path: `docs/f${i}.md`, action: 'update', content: 'n', baseContent: 'b'.repeat(PROPOSAL_VIEW_BASE_MAX_BYTES), bytes: 1 });
    expect(proposalViewSchema.safeParse({ ...view, files: [file(0)] }).success).toBe(true);
    expect(proposalViewSchema.safeParse({ ...view, files: [{ ...file(0), baseContent: 'b'.repeat(PROPOSAL_VIEW_BASE_MAX_BYTES + 1) }] }).success).toBe(false);
    expect(proposalViewSchema.safeParse({ ...view, files: [0, 1, 2, 3, 4].map(file) }).success).toBe(false);
  });

  it('job pages and proposal lists are bounded', () => {
    const job = { id: 'J'.repeat(22), agent: 'agent-console-engineer', status: 'running', createdAt: NOW, turns: 1, tokens: 1, proposals: [], cancelRequested: false, error: null };
    const ev = (n: number) => ({ n, at: NOW, kind: 'text', text: 't' });
    expect(jobViewSchema.safeParse({ ...job, events: Array.from({ length: JOB_EVENTS_PAGE }, (_, i) => ev(i)) }).success).toBe(true);
    expect(jobViewSchema.safeParse({ ...job, events: Array.from({ length: JOB_EVENTS_PAGE + 1 }, (_, i) => ev(i)) }).success).toBe(false);
    const sum = { id: PID, status: 'pending', agent: 'agent-console-engineer', title: 'T', createdAt: NOW, fileCount: 1, flagCount: 0 };
    expect(proposalListResponseSchema.safeParse({ proposals: Array(PROPOSAL_LIST_MAX).fill(sum) }).success).toBe(true);
    expect(proposalListResponseSchema.safeParse({ proposals: Array(PROPOSAL_LIST_MAX + 1).fill(sum) }).success).toBe(false);
  });
});
