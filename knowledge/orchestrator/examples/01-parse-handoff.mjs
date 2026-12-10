// Parse and validate an expert's Handoff block (format: .claude/skills/team-handoff/SKILL.md).
// Run: node knowledge/orchestrator/examples/01-parse-handoff.mjs
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const AGENTS = new Set(readdirSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../.claude/agents'))
  .map((f) => f.replace(/\.md$/, '')));
const STATUS = new Set(['done', 'blocked', 'needs-review']);

export function parseHandoff(text) {
  const start = text.lastIndexOf('## Handoff');
  if (start < 0) return { ok: false, errors: ['no "## Handoff" block'] };
  const fields = {}, next = [], errors = [];
  for (const line of text.slice(start).split('\n').slice(1)) {
    const m = line.match(/^- ([A-Za-z ]+):\s*(.*)$/);
    if (!m) { if (line.startsWith('## ')) break; continue; }
    const [, key, value] = m;
    if (key === 'Next') next.push(value); else fields[key] = value;
  }
  for (const k of ['Status', 'Summary', 'Files changed', 'Verification']) if (!fields[k]) errors.push(`missing ${k}`);
  if (fields.Status && !STATUS.has(fields.Status.trim())) errors.push(`bad Status "${fields.Status}"`);
  const routes = [];
  for (const n of next) {
    if (/^none\b/i.test(n)) continue;
    const m = n.match(/^([a-z0-9-]+)\s*(?:→|->)\s*(.+?)(\s*\(parallel\))?$/);
    if (!m) { errors.push(`unparseable Next "${n}"`); continue; }
    if (!AGENTS.has(m[1])) errors.push(`unknown agent "${m[1]}"`);
    routes.push({ agent: m[1], task: m[2].trim(), parallel: Boolean(m[3]) });
  }
  if (/not run/i.test(fields.Verification ?? '') && fields.Status === 'done')
    errors.push('Status done but Verification "not run": route to qa-engineer or mark needs-review');
  return { ok: errors.length === 0, errors, fields, routes };
}

const good = `Work done.
## Handoff
- Status: done
- Summary: Health Score v1 with 6 issue types.
- Files changed: src/engine/health.ts, tests/engine/health.test.ts
- Decisions made: weights in docs/02 §4
- Next: insight-writer → write Learn-mode copy for the 6 issue types (parallel)
- Next: qa-engineer → add golden files for health scores (parallel)
- Open questions for the owner: none
- Verification: vitest 42 passed`;
const r = parseHandoff(good);
assert.equal(r.ok, true, r.errors.join('; '));
assert.deepEqual(r.routes.map((x) => x.agent), ['insight-writer', 'qa-engineer']);
assert.ok(r.routes.every((x) => x.parallel));

const bad = `## Handoff
- Status: finished
- Summary: did it
- Files changed: none
- Next: design-team → make it pretty
- Verification: not run`;
const b = parseHandoff(bad);
assert.equal(b.ok, false);
assert.ok(b.errors.some((e) => e.includes('bad Status')));
assert.ok(b.errors.some((e) => e.includes('unknown agent "design-team"')));
assert.equal(parseHandoff('no block here').ok, false);
console.log(`PASS: handoff parser routes ${r.routes.length} tasks, rejects bad block (${b.errors.length} errors); ${AGENTS.size} agents known`);
