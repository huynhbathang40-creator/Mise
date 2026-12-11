import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { OUTPUT_RELATIVE, SENTINEL, buildAgents, parseFrontmatter } from '../../scripts/build-agents.ts';
import { ROOT } from './toml.ts';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function fakeRepo(agents: Record<string, string>, skills: string[] = ['team-handoff']): string {
  const root = mkdtempSync(path.join(tmpdir(), 'mise-agents-'));
  dirs.push(root);
  mkdirSync(path.join(root, '.claude/agents'), { recursive: true });
  for (const [file, text] of Object.entries(agents)) writeFileSync(path.join(root, '.claude/agents', file), text);
  for (const s of skills) {
    mkdirSync(path.join(root, '.claude/skills', s), { recursive: true });
    writeFileSync(path.join(root, '.claude/skills', s, 'SKILL.md'), `---\nname: ${s}\ndescription: x\n---\nSkill text for ${s}.\n`);
  }
  return root;
}
const agentFile = (name: string, extra = '', model = 'sonnet') =>
  `---\nname: ${name}\ndescription: "Does ${name} things."\ntools: Read, Write${extra}\nmodel: ${model}\nskills:\n  - team-handoff\n---\nYou are ${name}, a test agent.\n\n${SENTINEL}\nRead the knowledge folder.\n`;

describe('buildAgents on the real repository', () => {
  const { file, errors } = buildAgents(ROOT);

  it('reads all 17 agents with no error', () => {
    expect(errors).toEqual([]);
    expect(file.agents).toHaveLength(17);
    expect(file.agents.map((a) => a.name)).toEqual([...file.agents.map((a) => a.name)].sort());
  });
  it('resolves model aliases to API ids (D5)', () => {
    const by = Object.fromEntries(file.agents.map((a) => [a.name, a]));
    expect(by.orchestrator).toMatchObject({ modelAlias: 'opus', modelId: 'claude-opus-5-5' });
    expect(by['netlify-engineer']).toMatchObject({ modelAlias: 'sonnet', modelId: 'claude-sonnet-5-5' });
    expect(by['worldbank-api-integrator']).toMatchObject({ modelAlias: 'haiku', modelId: 'claude-haiku-5-5' });
  });
  it('puts the body and every preloaded skill into the prompt, with a matching hash and the sentinel', () => {
    const nash = file.agents.find((a) => a.name === 'netlify-engineer')!;
    expect(nash.skills.length).toBeGreaterThan(5);
    for (const s of nash.skills) expect(nash.prompt, s).toContain(`<skill name="${s}">`);
    expect(nash.prompt).toContain(SENTINEL);
    expect(nash.prompt_sha).toMatch(/^[0-9a-f]{64}$/);
    expect(nash.promptTokensEstimate).toBe(Math.ceil(Buffer.byteLength(nash.prompt) / 4));
    expect(nash.personality.startsWith('You are Nash')).toBe(true);
  });
  it('indexes knowledge/<agent>/ by path, size and hash, without its text', () => {
    const nash = file.agents.find((a) => a.name === 'netlify-engineer')!;
    expect(nash.knowledge.map((k) => k.path)).toEqual(expect.arrayContaining(['netlify-engineer/docs/env-vars-headers-blobs.md', 'netlify-engineer/examples/03-check-netlify-toml.py']));
    expect(nash.knowledge.every((k) => !k.path.includes('node_modules'))).toBe(true);
    expect(JSON.stringify(nash.knowledge)).not.toContain('Netlify environment variables');
  });
  it('only the orchestrator can delegate', () => {
    expect(file.agents.filter((a) => a.tools.includes('Agent')).map((a) => a.name)).toEqual(['orchestrator']);
  });
  it('writes to netlify/functions/_generated, never under dist/', () => {
    expect(OUTPUT_RELATIVE).toBe('netlify/functions/_generated/agents.json');
    expect(OUTPUT_RELATIVE.split('/')).not.toContain('dist');
    expect(readFileSync(path.join(ROOT, '.gitignore'), 'utf8')).toContain('netlify/functions/_generated/');
  });
});

describe('buildAgents validation', () => {
  const orchestrator = agentFile('orchestrator', ', Agent', 'opus');
  it('passes a minimal repository', () => {
    const { file, errors } = buildAgents(fakeRepo({ 'orchestrator.md': orchestrator, 'helper.md': agentFile('helper') }));
    expect(errors).toEqual([]);
    expect(file.agents.map((a) => a.name)).toEqual(['helper', 'orchestrator']);
  });
  it('fails on an unknown model alias', () => {
    const { errors } = buildAgents(fakeRepo({ 'orchestrator.md': orchestrator, 'helper.md': agentFile('helper', '', 'gpt') }));
    expect(errors.join()).toContain('unknown model alias');
  });
  it('fails when a second agent has the Agent tool', () => {
    const { errors } = buildAgents(fakeRepo({ 'orchestrator.md': orchestrator, 'helper.md': agentFile('helper', ', Agent') }));
    expect(errors.join()).toContain('only the orchestrator');
  });
  it('fails on a missing skill, a name that differs from the file, and a missing sentinel', () => {
    const repo = fakeRepo({
      'orchestrator.md': orchestrator,
      'a.md': agentFile('a').replace('team-handoff', 'no-such-skill'),
      'b.md': agentFile('c'),
      'd.md': agentFile('d').replace(SENTINEL, '## Something else'),
    });
    const text = buildAgents(repo).errors.join('\n');
    expect(text).toContain('missing skill no-such-skill');
    expect(text).toContain('file name must match name');
    expect(text).toContain('missing the');
  });
  it('parses quoted descriptions and lists', () => {
    const { fm, body } = parseFrontmatter(agentFile('x'), 'x.md');
    expect(fm.description).toBe('Does x things.');
    expect(fm.skills).toEqual(['team-handoff']);
    expect(body).toContain('You are x');
  });
});
