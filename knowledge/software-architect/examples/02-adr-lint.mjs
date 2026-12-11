// Lint ADRs against Nygard's format (docs/adr-format.md) and the owner's fixed decisions.
// Run: node knowledge/software-architect/examples/02-adr-lint.mjs [dir]
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const STATUS = /^Status: (proposed|accepted|deprecated|superseded by (\d{4}))$/m;
// Owner decisions an accepted ADR may not contradict (docs/decisions.md). Phrases, not single words.
const CONTRADICTS = [
  [/\b(upload|send|post)s? (the )?(file|rows|dataset)s? to (a |the )?(backend|server)/i, 'D0: files are processed in the browser only'],
  [/\b(parse|process)\w* (the )?files? on (a |the )?server/i, 'D0: files are processed in the browser only'],
  [/\bNetlify Pro\b|\bPro plan\b/i, 'D10: stay on the Netlify Free plan'],
  [/\b(pricing|payment|subscription) page/i, 'D11: no pricing or payment pages'],
  [/\bGitHub App\b/i, 'D3: fine-grained PAT, not a GitHub App'],
  [/\bdeploy previews?\b.*\b(enable|turn on)/i, 'D2: Deploy Previews stay off'],
];

export function lint(dir) {
  const errs = [];
  // README.md is the ADR index (docs/adr/README.md), not an ADR.
  const files = readdirSync(dir).filter((f) => f.endsWith('.md') && f.toLowerCase() !== 'readme.md').sort();
  const nums = files.map((f) => f.slice(0, 4));
  files.forEach((f, i) => {
    const t = readFileSync(path.join(dir, f), 'utf8');
    const e = (m) => errs.push(`${f}: ${m}`);
    if (!/^\d{4}-[a-z0-9-]+\.md$/.test(f)) e('file name must be NNNN-kebab-title.md');
    if (Number(nums[i]) !== i + 1) e(`numbering gap or reuse: expected ${String(i + 1).padStart(4, '0')}`);
    if (!t.startsWith(`# ${nums[i]}: `)) e('first line must be "# NNNN: Title"');
    const s = t.match(STATUS);
    if (!s) e('missing or invalid Status');
    else if (s[2] && !nums.includes(s[2])) e(`superseded by ${s[2]}, which does not exist`);
    for (const h of ['Context', 'Decision', 'Consequences', 'Alternatives considered'])
      if (!new RegExp(`^## ${h}\\s*\\n+\\S`, 'm').test(t)) e(`missing or empty "## ${h}"`);
    const decision = (t.split('## Decision')[1] ?? '').split('\n## ')[0];
    if (decision && !/\bWe will\b/.test(decision)) e('Decision should be active voice: "We will …"');
    if (/^\s*[-*] /m.test(decision)) e('Decision is bullet fragments; write full sentences');
    if (s && /accepted|proposed/.test(s[1])) new Set(CONTRADICTS.filter(([re]) => re.test(t)).map(([, why]) => why)).forEach((why) => e(`contradicts ${why}`));
  });
  return errs;
}

const here = path.dirname(fileURLToPath(import.meta.url));
if (process.argv[2]) { const e = lint(process.argv[2]); console.log(e.join('\n') || 'OK'); process.exit(e.length ? 1 : 0); }
assert.deepEqual(lint(path.join(here, 'fixtures/adr')), []);
const bad = lint(path.join(here, 'fixtures/adr-bad'));
for (const want of ['0003-pro-plan.md: numbering gap', 'superseded by 0009, which does not exist', 'missing or empty "## Consequences"',
  'Decision should be active voice', 'Decision is bullet fragments', 'contradicts D0'])
  assert.ok(bad.some((x) => x.includes(want)), `missed: ${want}\n${bad.join('\n')}`);
// A superseded ADR may mention what it reversed; only live decisions are checked for contradictions.
assert.ok(!bad.some((x) => x.includes('0003') && x.includes('D10')));
assert.ok(!lint(path.join(here, 'fixtures/adr')).some((x) => x.startsWith('README.md')), 'README.md must be skipped');
console.log(`PASS: 3 good ADRs clean (incl. a supersede chain, README.md skipped); ${bad.length} problems found in the bad set`);
