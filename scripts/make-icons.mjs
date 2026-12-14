/** Draws the Rezzy app icons (red "R" on charcoal) with no image dependencies:  npm run icons */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';

const OUT = fileURLToPath(new URL('../web/icons', import.meta.url));
const BG = [0x1b, 0x1b, 0x1d];
const FG = [0xff, 0x5a, 0x5f];

const dist = (px, py, [ax, ay], [bx, by]) => {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
};

// The "R" as stroked segments in a 0..1 box.
function glyph() {
  const segs = [
    [[0.18, 0.04], [0.18, 0.96]], // stem
    [[0.18, 0.04], [0.52, 0.04]], // top bar
    [[0.18, 0.52], [0.52, 0.52]], // middle bar
    [[0.46, 0.52], [0.86, 0.96]], // leg
  ];
  const cx = 0.52, cy = 0.28, r = 0.24; // bowl: right half-circle
  let prev = [cx, cy - r];
  for (let i = 1; i <= 20; i++) {
    const a = -Math.PI / 2 + (Math.PI * i) / 20;
    const p = [cx + r * Math.cos(a), cy + r * Math.sin(a)];
    segs.push([prev, p]);
    prev = p;
  }
  return segs;
}

function render(size, glyphScale) {
  const segs = glyph();
  const h = size * glyphScale;
  const w = h * 0.9;
  const x0 = (size - w) / 2, y0 = (size - h) / 2;
  const half = 0.085; // half stroke width in glyph units
  const rows = [];
  for (let y = 0; y < size; y++) {
    const row = Buffer.alloc(1 + size * 3);
    row[0] = 0; // filter: none
    for (let x = 0; x < size; x++) {
      let cover = 0;
      for (let sy = 0; sy < 3; sy++) {
        for (let sx = 0; sx < 3; sx++) {
          const gx = (x + (sx + 0.5) / 3 - x0) / w;
          const gy = (y + (sy + 0.5) / 3 - y0) / h;
          if (segs.some(([a, b]) => dist(gx, gy, a, b) <= half)) cover++;
        }
      }
      const t = cover / 9;
      for (let c = 0; c < 3; c++) row[1 + x * 3 + c] = Math.round(BG[c] + (FG[c] - BG[c]) * t);
    }
    rows.push(row);
  }
  return encodePng(size, size, Buffer.concat(rows));
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body) >>> 0);
  return Buffer.concat([len, body, crc]);
}

function encodePng(w, h, raw) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

mkdirSync(OUT, { recursive: true });
const files = {
  'icon-192.png': render(192, 0.62),
  'icon-512.png': render(512, 0.62),
  'icon-maskable-512.png': render(512, 0.46), // extra padding keeps the R inside the maskable safe zone
  'apple-touch-icon.png': render(180, 0.62),
};
for (const [name, buf] of Object.entries(files)) {
  writeFileSync(join(OUT, name), buf);
  console.log(`wrote web/icons/${name} (${buf.length} bytes)`);
}
