#!/usr/bin/env node
// Dev check of the basemap registration (scripts/sitemap/fit.json from build-basemap.mjs):
//  1. independent landmarks: official venues NOT used as control points whose spot can be read
//     off the official map (pixel in the 1600-px space, read by hand) → error in metres;
//  2. leave-one-out: refit without each control point and measure where it lands.
//   node scripts/sitemap/check-fit.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const fit = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/sitemap/fit.json'), 'utf8'));
const venues = Object.values(JSON.parse(fs.readFileSync(path.join(ROOT, 'site/data/schedule.json'), 'utf8')).venues);
const byName = new Map(venues.filter(v => v.geo === 'official').map(v => [v.name, v]));
const toM = v => [(v.lon - fit.lon0) * fit.KX, (v.lat - fit.lat0) * fit.KY];

// Read off the official map (icon / drawing of the place, not its text label).
// 'point': a small, clearly drawn spot. 'area': a big area whose official coordinate is some
// interior point, not necessarily where its logo/label is drawn — reported separately.
const CHECK = {
  'Oracle Den': [830, 752, 'point'],
  'Indigo World': [1075, 487, 'point'],
  'Laan Sap Pa Rod ลานสรรพรส': [960, 540, 'point'],
  'Boutique Bar': [839, 857, 'point'],
  'Ancestral Forest': [1149, 681, 'area'],
  'The Entrance': [655, 690, 'area'],
  'Wonderness': [926, 735, 'area'],
};

function solve(C) {
  const N = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], B = [[0, 0], [0, 0], [0, 0]];
  for (const { uv: [u, v], m } of C) { const r = [u, v, 1]; for (let i = 0; i < 3; i++) { for (let j = 0; j < 3; j++) N[i][j] += r[i] * r[j]; B[i][0] += r[i] * m[0]; B[i][1] += r[i] * m[1]; } }
  const M = N.map((r, i) => [...r, ...B[i]]);
  for (let c = 0; c < 3; c++) { let p = c; for (let r = c + 1; r < 3; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r; [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < 3; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let k = c; k < 5; k++) M[r][k] -= f * M[c][k]; } }
  const A = M.map((r, i) => [r[3] / r[i], r[4] / r[i]]);
  const aff = (u, v) => [u * A[0][0] + v * A[1][0] + A[2][0], u * A[0][1] + v * A[1][1] + A[2][1]];
  const R = C.map(c => { const p = aff(...c.uv); return { uv: c.uv, r: [c.m[0] - p[0], c.m[1] - p[1]] }; });
  return (u, v) => { const p = aff(u, v); let sw = fit.W0, dx = 0, dy = 0;
    for (const c of R) { const w = Math.exp(-((u - c.uv[0]) ** 2 + (v - c.uv[1]) ** 2) / (2 * fit.SIG ** 2)); sw += w; dx += w * c.r[0]; dy += w * c.r[1]; }
    return [p[0] + dx / sw, p[1] + dy / sw]; };
}
const C = fit.controls.map(c => ({ name: c.name, uv: c.uv, m: toM(byName.get(c.name)) }));
const warp = solve(C);
const stat = a => `median ${a.slice().sort((x, y) => x - y)[a.length >> 1].toFixed(1)} m, RMS ${Math.sqrt(a.reduce((s, x) => s + x * x, 0) / a.length).toFixed(1)} m, max ${Math.max(...a).toFixed(1)} m`;

console.log('Independent landmarks (not control points):');
const ind = [], area = [];
for (const [n, [u0, v0, kind]] of Object.entries(CHECK)) {
  const uv = [u0, v0];
  const v = byName.get(n); if (!v) { console.log('  (no official venue)', n); continue; }
  if (fit.controls.some(c => c.name === n)) { console.log('  (is a control point, skipped)', n); continue; }
  const e = Math.hypot(...warp(...uv).map((x, i) => x - toM(v)[i])); (kind === 'area' ? area : ind).push(e);
  console.log(`  ${n.padEnd(28)} ${kind.padEnd(5)} ${e.toFixed(1)} m`);
}
console.log('  point landmarks →', stat(ind));
if (area.length) console.log('  area venues (logo vs official interior point, indicative only) →', stat(area));
const loo = C.map((c, i) => Math.hypot(...solve(C.filter((_, j) => j !== i))(...c.uv).map((x, k) => x - c.m[k])));
console.log(`Leave-one-out over ${C.length} control points: ${stat(loo)}`);
console.log('  worst:', C.map((c, i) => [c.name, loo[i]]).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([n, e]) => `${n} ${e.toFixed(0)} m`).join(', '));
