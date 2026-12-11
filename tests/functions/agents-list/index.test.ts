// The real build output parses into the console's agent index (ADR 0004, D5). Owner: agent-console-engineer.
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildAgents } from '../../../scripts/build-agents.ts';
import { createAgentsIndex } from '../../../netlify/functions/_lib/agents.ts';

const root = path.resolve(import.meta.dirname, '../../..');

describe('agent index from scripts/build-agents.ts', () => {
  const { file, errors } = buildAgents(root);
  const index = createAgentsIndex(file);

  it('builds without errors and maps every agent to its own model (D5)', () => {
    expect(errors).toEqual([]);
    for (const a of index.publicList()) expect(['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']).toContain(a.modelId);
    expect(index.publicList().find((a) => a.name === 'agent-console-engineer')?.modelId).toBe('claude-opus-5-5');
  });

  it('system prompt = console preamble + agent body + skills + the knowledge folder text; the last block is cached', () => {
    const otto = index.get('agent-console-engineer');
    expect(otto).toBeDefined();
    const system = index.system(otto!);
    expect(system).toHaveLength(2);
    expect(system[1]?.cache_control).toEqual({ type: 'ephemeral' });
    expect(system[1]?.text).toContain('<skill name="agent-safety">');
    expect(system[1]?.text).toContain('<knowledge_file path="knowledge/agent-console-engineer/docs/github-git-data-api.md">');
    expect(index.systemSha(otto!)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('the public list never carries the prompt or knowledge text', () => {
    const json = JSON.stringify(index.publicList());
    expect(json).not.toContain('## Before you answer');
    expect(json).not.toContain('<knowledge_file');
  });
});
