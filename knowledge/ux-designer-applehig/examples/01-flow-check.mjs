// Check a flow spec against the HIG-derived rules in docs/hig-accessibility-and-layout.md.
// Run: node knowledge/ux-designer-applehig/examples/01-flow-check.mjs
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

export function checkFlow(flow) {
  const errs = [], { screens } = flow;
  const reach = new Set([flow.start]), queue = [flow.start];
  while (queue.length) for (const to of Object.values(screens[queue.shift()].next ?? {})) if (!reach.has(to)) { reach.add(to); queue.push(to); }
  for (const [id, s] of Object.entries(screens)) {
    const e = (m) => errs.push(`${id}: ${m}`);
    if (!reach.has(id)) e('unreachable from start');
    for (const to of Object.values(s.next ?? {})) if (!screens[to]) e(`goes to unknown screen ${to}`);
    if (!s.primary || !(s.primary in (s.next ?? {}))) e('needs exactly one primary action that leads somewhere');
    if (id !== flow.start && (!s.back || !screens[s.back])) e('no way back (every screen except start needs one)');
    // Every screen must reach the start again: no dead ends.
    const seen = new Set([id]), q = [id]; let home = id === flow.start;
    while (q.length && !home) { const c = screens[q.shift()]; for (const to of [...Object.values(c.next ?? {}), c.back].filter(Boolean)) { if (to === flow.start) home = true; if (!seen.has(to)) { seen.add(to); q.push(to); } } }
    if (!home) e('dead end: cannot get back to start');
    // Long work shows progress and can be cancelled (no time-boxed or blocking UI).
    if (s.states?.includes('loading') && !s.progress) e('loading state without progress');
    if (s.progress && !('cancel' in (s.next ?? {})) && s.primary !== 'cancel' && !s.back) e('long task cannot be cancelled');
    // Destructive actions: Undo, or a confirmation where Undo is impossible.
    for (const [action, to] of Object.entries(s.next ?? {}))
      // "discard" on the preview is safe: nothing was applied yet, so it is not destructive.
      if (/^(delete|reset|clear)/.test(action) && !s.destructive?.[action]) e(`destructive "${action}" has no undo/confirm`);
    // Error states need recovery copy in both languages.
    if (s.states?.includes('error') && id === 'parsing') for (const l of ['en', 'vi']) if (!flow.copy?.[`${id}.error`]?.[l]) e(`missing ${l} error copy`);
  }
  for (const [k, v] of Object.entries(flow.copy ?? {})) {
    if (/\b(error|failed|invalid)\b/i.test(v.en) && !/\b(try|pick|check|save)\b/i.test(v.en)) errs.push(`copy ${k}: says what failed but not what to do`);
  }
  return errs;
}

const flow = JSON.parse(readFileSync(new URL('./flow.json', import.meta.url)));
assert.deepEqual(checkFlow(flow), []);
const bad = structuredClone(flow);
delete bad.screens.recipe.destructive;                 // delete without undo
bad.screens.kit.next = {}; bad.screens.kit.back = null; // dead end
bad.screens.orphan = { primary: 'x', next: { x: 'home' }, back: 'home', states: [] };
bad.screens.preview.progress = false;                  // spinner with no progress
bad.copy['parsing.error'] = { en: 'Invalid file.', vi: 'Tệp không hợp lệ.' };
const errs = checkFlow(bad);
for (const want of ['recipe: destructive "delete"', 'kit: no way back', 'kit: dead end', 'orphan: unreachable',
  'preview: loading state without progress', 'says what failed but not what to do'])
  assert.ok(errs.some((x) => x.includes(want)), `missed ${want}\n${errs.join('\n')}`);
console.log(`PASS: ${Object.keys(flow.screens).length}-screen Mise flow passes; ${errs.length} planted problems caught`);
