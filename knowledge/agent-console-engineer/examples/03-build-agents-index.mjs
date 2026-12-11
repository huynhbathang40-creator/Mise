// Build the /agents list (name, model, personality, skills, tools) at BUILD time from
// .claude/agents/*.md, so the browser gets a static agents.json and never reads repo files.
// Frontmatter rules from the Claude Code subagents docs: YAML between '---' lines; required
// `name` (lowercase letters and hyphens) and `description`; optional tools, model, skills, ...
// The personality is the first paragraph of the body ("You are ...").
// The system prompt (whole body) is NOT shipped to the browser: the chat Function reads it server-side.
// Run: node knowledge/agent-console-engineer/examples/03-build-agents-index.mjs
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const dir = join(root, '.claude/agents');

/** Minimal parser for the frontmatter subset these files use: scalars, quoted strings, '- ' lists. */
export function parseAgent(text, file) {
  const m = text.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!m) throw new Error(`${file}: no frontmatter`);
  const fm = {}; let listKey = null;
  for (const line of m[1].split('\n')) {
    const item = line.match(/^\s+-\s+(.+)$/);
    if (item && listKey) { fm[listKey].push(item[1].trim()); continue; }
    const kv = line.match(/^([a-zA-Z_]+):\s*(.*)$/);
    if (!kv) continue;
    const [, k, v] = kv;
    if (v === '') { fm[k] = []; listKey = k; continue; }
    listKey = null;
    fm[k] = v.startsWith('"') ? JSON.parse(v) : v;
  }
  const errors = [];
  if (!/^[a-z][a-z-]*$/.test(fm.name ?? '')) errors.push('name must be lowercase-hyphen');
  if (`${fm.name}.md` !== file) errors.push('file name must match name');
  if (!fm.description) errors.push('description required');
  if (!['opus', 'sonnet', 'haiku', 'inherit'].includes(fm.model)) errors.push(`unexpected model ${fm.model}`);
  const personality = m[2].trim().split(/\n\s*\n/)[0].replace(/\*\*/g, '');
  return {
    entry: { name: fm.name, model: fm.model, description: fm.description, personality,
      tools: String(fm.tools ?? '').split(',').map((s) => s.trim()).filter(Boolean),
      skills: fm.skills ?? [], canDelegate: String(fm.tools ?? '').includes('Agent') },
    errors,
  };
}

const files = readdirSync(dir).filter((f) => f.endsWith('.md')).sort();
const parsed = files.map((f) => ({ f, ...parseAgent(readFileSync(join(dir, f), 'utf8'), f) }));
const agents = parsed.map((p) => p.entry);
const errors = parsed.flatMap((p) => p.errors.map((e) => `${p.f}: ${e}`));

// every listed skill must exist as .claude/skills/<skill>/SKILL.md
const skillDirs = new Set(readdirSync(join(root, '.claude/skills')));
for (const a of agents) for (const s of a.skills) if (!skillDirs.has(s)) errors.push(`${a.name}: missing skill ${s}`);

const byName = Object.fromEntries(agents.map((a) => [a.name, a]));
const pass = errors.length === 0 && agents.length === 17     // 16 + supabase-auth-engineer (D17)
  && byName.orchestrator?.canDelegate === true
  && agents.filter((a) => a.canDelegate).length === 1               // only the orchestrator has Agent
  && byName['ux-designer-applehig']?.personality.startsWith('You are Wren')
  && JSON.stringify(agents).length < 60_000;                        // small static file
console.log(JSON.stringify({ count: agents.length, errors,
  sample: agents.map((a) => `${a.name} (${a.model}, ${a.skills.length} skills): ${a.personality.slice(0, 50)}...`), pass }, null, 2));
if (!pass) process.exit(1);
