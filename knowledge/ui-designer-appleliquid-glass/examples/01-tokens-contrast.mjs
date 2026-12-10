// Check every text/surface token pair in every appearance against the HIG contrast table.
// Glass colours are translucent: composite them over the worst-case backdrop (white or black content
// scrolling underneath) before measuring.
// Run: node knowledge/ui-designer-appleliquid-glass/examples/01-tokens-contrast.mjs
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const tokens = JSON.parse(readFileSync(new URL('./tokens.json', import.meta.url)));
const parse = (h) => { const n = h.slice(1); const c = [0, 2, 4].map((i) => parseInt(n.slice(i, i + 2), 16) / 255);
  return { rgb: c, a: n.length === 8 ? parseInt(n.slice(6), 16) / 255 : 1 }; };
const over = (top, under) => top.rgb.map((c, i) => c * top.a + under[i] * (1 - top.a));
const lum = (rgb) => { const l = rgb.map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2]; };
export const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const MIN = { body: 4.5, large: 3 }; // HIG: up to 17 pt 4.5:1; 18 pt+ or bold 3:1

export function audit(t) {
  const rows = [];
  for (const [mode, pal] of Object.entries(t.appearances)) for (const p of t.pairs) for (const on of p.on) {
    const fg = parse(pal[p.fg]), bg = parse(pal[on]);
    // A translucent surface shows whatever scrolls beneath it: test over white and black.
    const backdrops = bg.a < 1 ? [[1, 1, 1], [0, 0, 0]] : [bg.rgb];
    const worst = Math.min(...backdrops.map((b) => ratio(over(fg, bg.a < 1 ? over(bg, b) : b), bg.a < 1 ? over(bg, b) : b)));
    rows.push({ mode, fg: p.fg, on, ratio: Math.round(worst * 100) / 100, min: MIN[p.size], ok: worst >= MIN[p.size] });
  }
  return rows;
}

// Sanity: the WCAG formula gives 21:1 for black on white and 1:1 for equal colours.
assert.equal(Math.round(ratio([0, 0, 0], [1, 1, 1])), 21);
assert.equal(ratio([0.5, 0.5, 0.5], [0.5, 0.5, 0.5]), 1);
const rows = audit(tokens);
const fails = rows.filter((r) => !r.ok);
assert.deepEqual(fails, [], 'contrast failures:\n' + JSON.stringify(fails, null, 1));
// And the check must catch a bad token: a pale grey label on glass.
const bad = structuredClone(tokens); bad.appearances.light.secondaryLabel = '#A0A0A8';
assert.ok(audit(bad).some((r) => !r.ok && r.fg === 'secondaryLabel'));
// Found by running this: glass at 72% (B8) gave secondary labels only 3.3:1 (light) / 3.1:1 (dark) over
// opposite-colour content; 85% (D9) is the thinnest regular glass that passes 4.5:1 without counting blur.
const g = rows.find((r) => r.mode === 'light' && r.fg === 'secondaryLabel' && r.on === 'glass');
console.log(`PASS: ${rows.length} pairs across 4 appearances meet HIG/WCAG minimums; lowest = ${Math.min(...rows.map((r) => r.ratio))}:1; secondary label on light glass (worst backdrop) = ${g.ratio}:1`);
