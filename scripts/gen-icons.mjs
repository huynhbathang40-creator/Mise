// Generates the Mise PWA icons with pure node (zlib only): five bar-chart columns that form an "M" on the accent colour
// (outer bars white, inner bars mint). Same drawing as public/icons/mise.svg.
// Run: node scripts/gen-icons.mjs   Output: public/icons/{192,512,maskable-512,apple-180}.png
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ACCENT = [0x1f, 0x6f, 0x5c];
const WHITE = [255, 255, 255];
const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public/icons');
const SS = 4; // supersampling per axis

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
};
function png(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// Five bars, bottoms aligned, heights high-mid-low-mid-high so the tops trace an "M". Unit coordinates, kept inside
// the maskable safe zone (a 40% radius circle).
const MINT = [0x9f, 0xe3, 0xcc];
const BAR_W = 0.08, GAP = 0.0525, LEFT = 0.195, BOTTOM = 0.72, BAR_R = 0.02;
const HEIGHTS = [0.44, 0.31, 0.2, 0.31, 0.44];
const BARS = HEIGHTS.map((h, i) => ({ x0: LEFT + i * (BAR_W + GAP), y0: BOTTOM - h, color: i === 0 || i === 4 ? WHITE : MINT }));
function barAt(x, y) {
  for (const b of BARS) {
    const x1 = b.x0 + BAR_W;
    if (x < b.x0 || x > x1 || y < b.y0 || y > BOTTOM) continue;
    const cx = Math.min(Math.max(x, b.x0 + BAR_R), x1 - BAR_R), cy = Math.min(Math.max(y, b.y0 + BAR_R), BOTTOM - BAR_R);
    if (Math.hypot(x - cx, y - cy) <= BAR_R) return b.color;
  }
  return null;
}
// Rounded-square coverage for the "any" icons (corner radius 22%); maskable and apple are full bleed.
const inRounded = (x, y, r = 0.22) => {
  const cx = Math.min(Math.max(x, r), 1 - r), cy = Math.min(Math.max(y, r), 1 - r);
  return Math.hypot(x - cx, y - cy) <= r;
};

function render(size, rounded) {
  const buf = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let bg = 0;
      const sum = [0, 0, 0];
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const u = (x + (sx + 0.5) / SS) / size, v = (y + (sy + 0.5) / SS) / size;
          if (!rounded || inRounded(u, v)) {
            bg++;
            const c = barAt(u, v) ?? ACCENT;
            for (let k = 0; k < 3; k++) sum[k] += c[k];
          }
        }
      }
      const n = SS * SS, o = (y * size + x) * 4;
      for (let c = 0; c < 3; c++) buf[o + c] = bg ? Math.round(sum[c] / bg) : 0;
      buf[o + 3] = Math.round((bg / n) * 255);
    }
  }
  return png(size, buf);
}

mkdirSync(OUT, { recursive: true });
const files = { '192.png': render(192, true), '512.png': render(512, true), 'maskable-512.png': render(512, false), 'apple-180.png': render(180, false) };
for (const [name, data] of Object.entries(files)) writeFileSync(path.join(OUT, name), data);
console.log('icons written to', OUT, Object.keys(files).join(', '));
