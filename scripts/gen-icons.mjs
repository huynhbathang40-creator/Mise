// Generates the Mise PWA icons with pure node (zlib only): a white "M" monogram on the accent colour.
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

// "M" as a thick polyline in unit coordinates (kept inside the maskable safe zone, a 40% radius circle).
const M = [[0.28, 0.7], [0.28, 0.3], [0.5, 0.56], [0.72, 0.3], [0.72, 0.7]];
const HALF_STROKE = 0.05;
function distSeg(px, py, [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}
const inM = (x, y) => M.slice(1).some((p, i) => distSeg(x, y, M[i], p) <= HALF_STROKE);
// Rounded-square coverage for the "any" icons (corner radius 22%); maskable and apple are full bleed.
const inRounded = (x, y, r = 0.22) => {
  const cx = Math.min(Math.max(x, r), 1 - r), cy = Math.min(Math.max(y, r), 1 - r);
  return Math.hypot(x - cx, y - cy) <= r;
};

function render(size, rounded) {
  const buf = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let bg = 0, fg = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const u = (x + (sx + 0.5) / SS) / size, v = (y + (sy + 0.5) / SS) / size;
          if (!rounded || inRounded(u, v)) {
            bg++;
            if (inM(u, v)) fg++;
          }
        }
      }
      const n = SS * SS, o = (y * size + x) * 4;
      const f = bg ? fg / bg : 0;
      for (let c = 0; c < 3; c++) buf[o + c] = Math.round(ACCENT[c] * (1 - f) + WHITE[c] * f);
      buf[o + 3] = Math.round((bg / n) * 255);
    }
  }
  return png(size, buf);
}

mkdirSync(OUT, { recursive: true });
const files = { '192.png': render(192, true), '512.png': render(512, true), 'maskable-512.png': render(512, false), 'apple-180.png': render(180, false) };
for (const [name, data] of Object.entries(files)) writeFileSync(path.join(OUT, name), data);
console.log('icons written to', OUT, Object.keys(files).join(', '));
