// Check a commit message before the orchestrator commits to main:
// descriptive subject, no model names/IDs (CLAUDE.md rule), session footer present.
// Run: node knowledge/orchestrator/examples/03-commit-message-check.mjs   (or pipe a message: git log -1 --format=%B | node 03-... -)
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const MODEL = /\b(claude-[a-z]+-\d|opus|sonnet|haiku|fable|mythos)\b/i;
export function checkCommit(msg) {
  const errors = [];
  const lines = msg.trimEnd().split('\n');
  const subject = lines[0] ?? '';
  if (subject.length < 10 || subject.length > 72) errors.push(`subject length ${subject.length} (want 10-72)`);
  if (/^(wip|fix|update|changes?)\.?$/i.test(subject.trim())) errors.push('subject is not descriptive');
  if (lines.length > 1 && lines[1] !== '') errors.push('line 2 must be blank');
  // Model names are allowed only in the Co-Authored-By trailer (git attribution).
  const body = lines.filter((l) => !/^Co-Authored-By:/i.test(l)).join('\n');
  if (MODEL.test(body)) errors.push(`names a model: "${body.match(MODEL)[0]}"`);
  if (!/^Claude-Session: https:\/\/claude\.ai\/code\/session_\w+$/m.test(msg)) errors.push('missing Claude-Session trailer');
  return errors;
}

if (process.argv[2] === '-') {
  const e = checkCommit(readFileSync(0, 'utf8'));
  console.log(e.length ? e.join('\n') : 'OK'); process.exit(e.length ? 1 : 0);
}
const footer = '\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>\nClaude-Session: https://claude.ai/code/session_01WCDcmdJuzuyguWbHDrjHcL';
assert.deepEqual(checkCommit('Add Health Score engine with six issue types\n\nWeights follow docs/02.' + footer), []);
assert.ok(checkCommit('wip' + footer).some((e) => e.includes('length') || e.includes('descriptive')));
assert.ok(checkCommit('Tune insight prompt for claude-haiku-5-5 output' + footer).some((e) => e.includes('names a model')));
assert.ok(checkCommit('Add Health Score engine with six issue types').some((e) => e.includes('Claude-Session')));
console.log('PASS: good message accepted; vague, model-naming and footer-less messages rejected');
