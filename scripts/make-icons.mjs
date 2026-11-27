#!/usr/bin/env node
// Generates PNG app icons (no dependencies) matching site/icons/icon.svg.
import fs from 'node:fs'; import zlib from 'node:zlib';
const crcT = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
const crc = b => { let c = -1; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
const hex = s => [1, 3, 5].map(i => parseInt(s.slice(i, i + 2), 16));
function png(N) {
  const S = N / 512, raw = Buffer.alloc((N * 3 + 1) * N);
  const bg = hex('#1f3b2d'), fruit = hex('#f2b632'), leaf = hex('#9fd3a6');
  for (let y = 0; y < N; y++) { raw[y * (N * 3 + 1)] = 0; for (let x = 0; x < N; x++) {
    const X = x / S, Y = y / S; let c = bg;
    if ((X - 256) ** 2 + (Y - 290) ** 2 < 150 ** 2) c = fruit;
    else if (((X - 290) / 48) ** 2 + ((Y - 100) / 22) ** 2 < 1 && Y < 140) c = leaf;
    raw.set(c, y * (N * 3 + 1) + 1 + x * 3); } }
  const ih = Buffer.alloc(13); ih.writeUInt32BE(N, 0); ih.writeUInt32BE(N, 4); ih[8] = 8; ih[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
for (const n of [180, 192, 512]) fs.writeFileSync(new URL(`../site/icons/icon-${n}.png`, import.meta.url), png(n));
console.log('icons written');
