// Turn a task list with dependencies into parallel waves (Kahn's algorithm) and detect cycles.
// Every task in a wave is launched in the same turn.
// Run: node knowledge/orchestrator/examples/02-plan-waves.mjs
import assert from 'node:assert/strict';

export function planWaves(tasks) {
  const ids = new Set(tasks.map((t) => t.id));
  const indeg = new Map(tasks.map((t) => [t.id, 0]));
  const out = new Map(tasks.map((t) => [t.id, []]));
  for (const t of tasks) for (const d of t.after ?? []) {
    if (!ids.has(d)) throw new Error(`${t.id} depends on unknown task ${d}`);
    indeg.set(t.id, indeg.get(t.id) + 1); out.get(d).push(t.id);
  }
  const waves = []; let ready = tasks.filter((t) => indeg.get(t.id) === 0).map((t) => t.id);
  let seen = 0;
  while (ready.length) {
    waves.push(ready.sort()); seen += ready.length;
    const next = [];
    for (const id of ready) for (const n of out.get(id)) { indeg.set(n, indeg.get(n) - 1); if (indeg.get(n) === 0) next.push(n); }
    ready = next;
  }
  if (seen !== tasks.length) throw new Error('cycle: ' + tasks.filter((t) => indeg.get(t.id) > 0).map((t) => t.id).join(', '));
  return waves;
}

// "Ship the Health Score screen" with review gates.
const tasks = [
  { id: 'adr-engine-contract', owner: 'software-architect' },
  { id: 'flow-upload-to-score', owner: 'ux-designer-applehig' },
  { id: 'tokens-score-ring', owner: 'ui-designer-appleliquid-glass' },
  { id: 'health-score-engine', owner: 'data-profiling-engineer', after: ['adr-engine-contract'] },
  { id: 'learn-mode-copy', owner: 'insight-writer', after: ['flow-upload-to-score'] },
  { id: 'score-screen', owner: 'frontend-engineer', after: ['health-score-engine', 'tokens-score-ring', 'flow-upload-to-score'] },
  { id: 'privacy-review', owner: 'security-privacy-expert', after: ['score-screen'] },
  { id: 'e2e-and-axe', owner: 'qa-engineer', after: ['score-screen', 'learn-mode-copy'] },
];
const waves = planWaves(tasks);
assert.deepEqual(waves, [
  ['adr-engine-contract', 'flow-upload-to-score', 'tokens-score-ring'],
  ['health-score-engine', 'learn-mode-copy'],
  ['score-screen'],
  ['e2e-and-axe', 'privacy-review'],
]);
assert.throws(() => planWaves([{ id: 'a', after: ['b'] }, { id: 'b', after: ['a'] }]), /cycle/);
assert.throws(() => planWaves([{ id: 'a', after: ['ghost'] }]), /unknown task/);
console.log('PASS: 8 tasks -> 4 waves; widest wave runs 3 experts at once; cycles rejected');
waves.forEach((w, i) => console.log(`  wave ${i + 1}: ${w.join(', ')}`));
