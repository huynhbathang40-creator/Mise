// Check a web app manifest against the Chromium installability rules on MDN
// ("Making PWAs installable", retrieved 2026-12-10) plus Mise's own rules.
// Run: node knowledge/pwa-mobile-expert/examples/01-check-manifest.mjs
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

/** Read width/height from a PNG IHDR chunk. */
function pngSize(buf) {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('not a PNG');
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
}

export function checkManifest(m, readIcon) {
  const errors = [];
  const warnings = [];
  // MDN required members (Chromium)
  if (!m.name && !m.short_name) errors.push('name or short_name is required');
  if (!m.start_url) errors.push('start_url is required');
  if (!m.display && !m.display_override) errors.push('display and/or display_override is required');
  if (m.prefer_related_applications === true) errors.push('prefer_related_applications must be false or absent');
  const icons = Array.isArray(m.icons) ? m.icons : [];
  const has = (n) => icons.some((i) => String(i.sizes).split(/\s+/).includes(`${n}x${n}`));
  if (!has(192)) errors.push('icons must include 192x192');
  if (!has(512)) errors.push('icons must include 512x512');
  // declared size must match the real file
  for (const i of icons) {
    const real = pngSize(readIcon(i.src));
    if (`${real.w}x${real.h}` !== i.sizes) errors.push(`${i.src}: declared ${i.sizes}, file is ${real.w}x${real.h}`);
  }
  // Mise rules
  if (m.display !== 'standalone') warnings.push('Mise uses display: standalone');
  if (!icons.some((i) => (i.purpose || '').includes('maskable'))) warnings.push('add a maskable icon for Android');
  if (!m.id) warnings.push('set id so the app identity survives start_url changes');
  if (!m.description) warnings.push('description is shown in the Android install prompt');
  if (m.short_name && m.short_name.length > 12) warnings.push('short_name over 12 chars may be cut on the home screen');
  return { errors, warnings, ok: errors.length === 0 };
}

const read = (p) => readFileSync(join(here, 'offline-app', p.replace(/^\//, '')));
const good = JSON.parse(read('/manifest.webmanifest'));
const r1 = checkManifest(good, read);

// a broken manifest must be caught
const bad = { short_name: 'Mise', display: 'browser', prefer_related_applications: true,
  icons: [{ src: '/icon-192.png', sizes: '512x512', type: 'image/png' }] };
const r2 = checkManifest(bad, read);

const expectBad = [
  'start_url is required',
  'prefer_related_applications must be false or absent',
  'icons must include 192x192',
  '/icon-192.png: declared 512x512, file is 192x192',
];
const pass = r1.ok && r1.warnings.length === 0 && !r2.ok && expectBad.every((e) => r2.errors.includes(e));
console.log(JSON.stringify({ good: r1, bad: r2, pass }, null, 2));
if (!pass) process.exit(1);
