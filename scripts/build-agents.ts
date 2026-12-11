// Build step for the Agent Console (ADR 0004, docs/08 AC1.9). Owner: netlify-engineer.
//   tsx scripts/build-agents.ts   ->   netlify/functions/_generated/agents.json   (git-ignored, bundled into the Functions)
// Reads `.claude/agents/*.md` (frontmatter + body), the preloaded `.claude/skills/<skill>/SKILL.md` files and an index of
// `knowledge/<agent>/`; writes name, description, personality, model alias and id, skills, the full system prompt,
// its SHA-256 and a token estimate. Needs no environment variable (the build runs in an empty environment).
// NEVER writes under dist/: the scan of dist/ fails on `agents.json`, `prompt_sha` and the sentinel line below.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Same alias map as `MODEL_IDS` in netlify/functions/_lib/anthropic.ts (a test keeps them equal). `inherit` is Sonnet. */
export const MODEL_IDS: Record<string, string> = {
  haiku: 'claude-haiku-5-5',
  sonnet: 'claude-sonnet-5-5',
  opus: 'claude-opus-5-5',
  inherit: 'claude-sonnet-5-5',
};
export const SENTINEL = '## Before you answer';
export const OUTPUT_RELATIVE = 'netlify/functions/_generated/agents.json';
const NAME = /^[a-z][a-z-]*$/;
const BYTES_PER_TOKEN = 4;
/** Cap on one agent's knowledge text: it is part of every console call's (cached) system prompt. */
export const MAX_KNOWLEDGE_BYTES = 96 * 1024;

export interface KnowledgeFile {
  path: string;
  bytes: number;
  sha256: string;
}

export interface AgentEntry {
  name: string;
  description: string;
  personality: string;
  modelAlias: string;
  modelId: string;
  tools: string[];
  skills: string[];
  /** Full system text: the agent body, then each preloaded skill. Never sent to the browser (ADR 0004). */
  prompt: string;
  prompt_sha: string;
  promptTokensEstimate: number;
  knowledge: KnowledgeFile[];
  /**
   * The text of every file in `knowledge/<agent>/`, each wrapped in `<knowledge_file path="...">`. Added for the Agent
   * Console (agent-console-engineer, docs/08 AC1.2): the chat Function appends it to the cached system prompt. Never sent
   * to the browser. Kept separate from `knowledge` (the index) so the index stays text-free.
   */
  knowledgeText: string;
}

export interface AgentsFile {
  schema: 1;
  agents: AgentEntry[];
}

const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');

/** Frontmatter subset these files use: scalars, double-quoted strings (JSON), `- ` lists. */
export function parseFrontmatter(text: string, file: string): { fm: Record<string, string | string[]>; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!m) throw new Error(`${file}: no frontmatter`);
  const fm: Record<string, string | string[]> = {};
  let listKey: string | null = null;
  for (const line of (m[1] ?? '').split(/\r?\n/)) {
    const item = /^\s+-\s+(.+)$/.exec(line);
    if (item && listKey !== null) {
      (fm[listKey] as string[]).push((item[1] ?? '').trim());
      continue;
    }
    const kv = /^([a-zA-Z_]+):\s*(.*)$/.exec(line);
    if (!kv) continue;
    const key = kv[1] ?? '';
    const value = (kv[2] ?? '').trim();
    if (value === '') {
      fm[key] = [];
      listKey = key;
      continue;
    }
    listKey = null;
    fm[key] = value.startsWith('"') ? (JSON.parse(value) as string) : value;
  }
  return { fm, body: m[2] ?? '' };
}

function walk(dir: string, base: string, out: KnowledgeFile[]): void {
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, base, out);
    else if (entry.isFile()) {
      const buf = readFileSync(full);
      out.push({ path: path.relative(base, full).split(path.sep).join('/'), bytes: buf.length, sha256: sha256(buf) });
    }
  }
}

export function buildAgents(root: string): { file: AgentsFile; errors: string[] } {
  const errors: string[] = [];
  const agentsDir = path.join(root, '.claude/agents');
  const skillsDir = path.join(root, '.claude/skills');
  const files = readdirSync(agentsDir).filter((f) => f.endsWith('.md')).sort();
  const agents: AgentEntry[] = [];

  for (const file of files) {
    const text = readFileSync(path.join(agentsDir, file), 'utf8');
    let parsed;
    try {
      parsed = parseFrontmatter(text, file);
    } catch (e) {
      errors.push((e as Error).message);
      continue;
    }
    const { fm, body } = parsed;
    const str = (k: string) => (typeof fm[k] === 'string' ? (fm[k] as string) : '');
    const list = (k: string) => (Array.isArray(fm[k]) ? (fm[k] as string[]) : []);
    const name = str('name');
    const alias = str('model');
    if (!NAME.test(name)) errors.push(`${file}: name must be lowercase letters and hyphens`);
    if (`${name}.md` !== file) errors.push(`${file}: file name must match name`);
    if (str('description') === '') errors.push(`${file}: description required`);
    if (!(alias in MODEL_IDS)) errors.push(`${file}: unknown model alias "${alias}"`);
    if (!body.includes(SENTINEL)) errors.push(`${file}: missing the "${SENTINEL}" section`);
    const tools = str('tools').split(',').map((s) => s.trim()).filter(Boolean);
    const skills = list('skills');

    let prompt = body.trim();
    for (const skill of skills) {
      const skillFile = path.join(skillsDir, skill, 'SKILL.md');
      if (!existsSync(skillFile)) {
        errors.push(`${file}: missing skill ${skill}`);
        continue;
      }
      const skillBody = parseFrontmatter(readFileSync(skillFile, 'utf8'), `${skill}/SKILL.md`).body.trim();
      prompt += `\n\n---\n\n<skill name="${skill}">\n${skillBody}\n</skill>`;
    }
    const knowledge: KnowledgeFile[] = [];
    const kdir = path.join(root, 'knowledge', name);
    if (NAME.test(name) && existsSync(kdir) && statSync(kdir).isDirectory()) walk(kdir, path.join(root, 'knowledge'), knowledge);
    const knowledgeText = knowledge
      .map((k) => {
        const text = readFileSync(path.join(root, 'knowledge', k.path), 'utf8');
        return `<knowledge_file path="knowledge/${k.path}">\n${text.trimEnd()}\n</knowledge_file>`;
      })
      .join('\n\n');
    if (Buffer.byteLength(knowledgeText, 'utf8') > MAX_KNOWLEDGE_BYTES) {
      errors.push(`${file}: knowledge/${name}/ is over ${MAX_KNOWLEDGE_BYTES} bytes (the console sends it with every chat call)`);
    }

    const personality = body.trim().split(/\n\s*\n/)[0]?.replace(/\*\*/g, '') ?? '';
    agents.push({
      name,
      description: str('description'),
      personality,
      modelAlias: alias,
      modelId: MODEL_IDS[alias] ?? MODEL_IDS.inherit ?? '',
      tools,
      skills,
      prompt,
      prompt_sha: sha256(prompt),
      promptTokensEstimate: Math.ceil(Buffer.byteLength(prompt, 'utf8') / BYTES_PER_TOKEN),
      knowledge,
      knowledgeText,
    });
  }

  const delegating = agents.filter((a) => a.tools.includes('Agent')).map((a) => a.name);
  if (delegating.length !== 1 || delegating[0] !== 'orchestrator') {
    errors.push(`only the orchestrator may have the Agent tool (found: ${delegating.join(', ') || 'none'})`);
  }
  if (agents.length === 0) errors.push('no agents found in .claude/agents');
  return { file: { schema: 1, agents }, errors };
}

function main(): void {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const { file, errors } = buildAgents(root);
  if (errors.length > 0) {
    for (const e of errors) console.error(`build-agents: ${e}`);
    process.exit(1);
  }
  const out = path.join(root, OUTPUT_RELATIVE);
  if (out.split(path.sep).includes('dist')) throw new Error('refusing to write agents.json under dist/');
  mkdirSync(path.dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(file) + '\n');
  console.log(`build-agents: ${file.agents.length} agents -> ${OUTPUT_RELATIVE}`);
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
