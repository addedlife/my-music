// Generates crisp app icons (warm gradient tile + white eighth-note) with no dependencies.
import { writeFileSync, mkdirSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
const crcT = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) { const l = Buffer.alloc(4); l.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); }
function png(w, h, rgba) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4); }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
const lerp = (a, b, t) => a + (b - a) * t;
function inNote(x, y) { // unit coords 0..1
  const head = ((x - 0.40) / 0.13) ** 2 + ((y - 0.70) / 0.095) ** 2 <= 1;
  const stem = x >= 0.49 && x <= 0.54 && y >= 0.24 && y <= 0.70;
  const fx = x - 0.54, fy = y - 0.24;
  const flag = fx >= 0 && fx <= 0.17 && fy >= 0 && fy <= 0.26 && fy <= 0.08 + fx * 0.9 && fy >= fx * 0.9 - 0.02 && !(fy > 0.12 + fx * 0.3 && fx < 0.08 && fy > 0.1);
  return head || stem || flag;
}
function render(size) {
  const buf = Buffer.alloc(size * size * 4); const ss = 4;
  for (let py = 0; py < size; py++) for (let px = 0; px < size; px++) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let sy = 0; sy < ss; sy++) for (let sx = 0; sx < ss; sx++) {
      const x = (px + (sx + 0.5) / ss) / size, y = (py + (sy + 0.5) / ss) / size;
      const t = (x + y) / 2;
      let cr = lerp(255, 236, t), cg = lerp(138, 64, t), cb = lerp(76, 84, t);
      const gl = Math.max(0, 1 - Math.hypot(x - 0.28, y - 0.2) / 0.6) * 0.22;
      cr = lerp(cr, 255, gl); cg = lerp(cg, 255, gl); cb = lerp(cb, 255, gl);
      if (inNote(x, y)) { cr = 255; cg = 255; cb = 255; }
      r += cr; g += cg; b += cb; a += 255;
    }
    const n = ss * ss, i = (py * size + px) * 4;
    buf[i] = r / n; buf[i + 1] = g / n; buf[i + 2] = b / n; buf[i + 3] = a / n;
  }
  return png(size, size, buf);
}
mkdirSync('public', { recursive: true });
for (const s of [192, 512]) writeFileSync('public/icon-' + s + '.png', render(s));
console.log('icons written');
