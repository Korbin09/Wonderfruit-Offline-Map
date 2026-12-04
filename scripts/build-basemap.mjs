#!/usr/bin/env node
// Build the offline basemap site/data/basemap.json from scripts/sitemap/trace.json.
//
// trace.json holds a simplified redraw of the official Wonderfruit 2026 festival
// map (land outline, lakes, woods, roads/parking, main walkways, camping zones,
// gates/areas, toilets and first-aid points), in pixel coordinates of the official map scaled to 1600 px wide.
// The redraw is produced by scripts/sitemap/trace.py (dev-only, OpenCV) plus hand
// tracing; this script only georeferences it:
//
//   1. affine fit  pixel → local metres  from the `control` points (stage name →
//      pixel on the official map) against the official venue lat/lon in
//      site/data/schedule.json;
//   2. a smooth local correction (Gaussian-weighted control residuals that fade to
//      zero away from stages), so stage markers sit on the features drawn around
//      them on the official map (that map is illustrated, not surveyed);
//   3. everything converted to lat/lon (6 decimals) and written with names (en/zh).
//
//   node scripts/build-basemap.mjs
//
// No dependencies; Node >= 20. On any error the previous file is kept.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'scripts/sitemap/trace.json');
const SCHED = path.join(ROOT, 'site/data/schedule.json');
const OUT = path.join(ROOT, 'site/data/basemap.json');
const FIT = path.join(ROOT, 'scripts/sitemap/fit.json');
const log = (...a) => console.error('[basemap]', ...a);

function main() {
  const tr = JSON.parse(fs.readFileSync(SRC, 'utf8'));
  const venues = Object.values(JSON.parse(fs.readFileSync(SCHED, 'utf8')).venues);
  const byName = new Map(venues.filter(v => v.geo && v.lat != null).map(v => [v.name, v]));

  const lat0 = venues.reduce((s, v) => s + (v.lat || 0), 0) / venues.filter(v => v.lat).length;
  const lon0 = venues.reduce((s, v) => s + (v.lon || 0), 0) / venues.filter(v => v.lon).length;
  const KX = 111320 * Math.cos(lat0 * Math.PI / 180), KY = 110574;
  const toM = (lat, lon) => [(lon - lon0) * KX, (lat - lat0) * KY];
  const toLL = (x, y) => [+(lat0 + y / KY).toFixed(6), +(lon0 + x / KX).toFixed(6)];

  // control pairs: pixel [u,v] → metres [x,y]
  const C = [];
  for (const [name, uv] of Object.entries(tr.control)) {
    const v = byName.get(name);
    if (v) C.push({ name, uv, m: toM(v.lat, v.lon) });
    else log('control without official venue coords, skipped:', name);
  }
  if (C.length < 6) throw new Error(`only ${C.length} control points`);

  // least squares affine: [x y] = [u v 1] · A  (A is 3×2), via normal equations
  const N = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], B = [[0, 0], [0, 0], [0, 0]];
  for (const { uv: [u, v], m } of C) {
    const r = [u, v, 1];
    for (let i = 0; i < 3; i++) { for (let j = 0; j < 3; j++) N[i][j] += r[i] * r[j]; B[i][0] += r[i] * m[0]; B[i][1] += r[i] * m[1]; }
  }
  const A = solve3(N, B);
  const aff = (u, v) => [u * A[0][0] + v * A[1][0] + A[2][0], u * A[0][1] + v * A[1][1] + A[2][1]];
  for (const c of C) { const p = aff(...c.uv); c.r = [c.m[0] - p[0], c.m[1] - p[1]]; }
  const rms = Math.sqrt(C.reduce((s, c) => s + c.r[0] ** 2 + c.r[1] ** 2, 0) / C.length);
  const mpp = Math.sqrt(Math.abs(A[0][0] * A[1][1] - A[0][1] * A[1][0]));
  log(`${C.length} control points, ${mpp.toFixed(3)} m/px, affine RMS ${rms.toFixed(1)} m (max ${Math.max(...C.map(c => Math.hypot(...c.r))).toFixed(1)} m)`);
  if (rms > 60) throw new Error('affine fit too poor — check control points');

  // local correction: Gaussian-weighted residuals; W0 makes it fade far from stages
  const SIG = 45, W0 = 0.25; // px
  const warp = (u, v) => {
    const p = aff(u, v);
    let sw = W0, dx = 0, dy = 0;
    for (const c of C) {
      const w = Math.exp(-((u - c.uv[0]) ** 2 + (v - c.uv[1]) ** 2) / (2 * SIG * SIG));
      sw += w; dx += w * c.r[0]; dy += w * c.r[1];
    }
    return toLL(p[0] + dx / sw, p[1] + dy / sw);
  };
  const after = Math.sqrt(C.reduce((s, c) => { const [la, lo] = warp(...c.uv); const [x, y] = toM(la, lo); return s + (x - c.m[0]) ** 2 + (y - c.m[1]) ** 2; }, 0) / C.length);
  log(`after local correction RMS ${after.toFixed(1)} m`);

  // The fit itself, for dev tools that reuse this registration (scripts/sitemap/warp-raster.py
  // warps the official raster with exactly the same transform, so stages and the redraw line up).
  const fitOut = { note: 'pixel (official map scaled to 1600 px wide) -> local metres (x east, y north) = [u v 1]·A + Gaussian-weighted residuals; metres -> lat/lon via lat0/lon0/KX/KY',
    space: 1600, lat0, lon0, KX, KY, SIG, W0, A, controls: C.map(c => ({ name: c.name, uv: c.uv, r: c.r.map(x => +x.toFixed(3)) })) };
  fs.writeFileSync(FIT, JSON.stringify(fitOut, null, 1) + '\n');

  const ring = pts => pts.map(([u, v]) => warp(u, v));
  const features = [];
  const t = tr.traced;
  // drawing order: land, woods, roads/parking, districts, water, zones, walkways
  for (const c of t.land) features.push({ k: 'land', area: 1, c: ring(c) });
  for (const c of t.wood) features.push({ k: 'wood', area: 1, c: ring(c) });
  for (const c of t.tan) features.push({ k: 'tan', area: 1, c: ring(c) });
  // Named areas of the official map (Living Village, Wonderness, …), hand-traced: tinted, big label at overview zoom.
  for (const d of tr.districts || []) features.push({ k: 'dist', area: 1, en: d.en, zh: d.zh, tone: d.tone, ...(d.v ? { v: d.v } : {}), ...(d.at ? { at: warp(...d.at) } : {}), c: ring(d.c) });
  for (const c of t.water) features.push({ k: 'water', area: 1, c: ring(c) });
  for (const z of tr.zones) features.push({ k: z.k, area: 1, en: z.en, zh: z.zh, c: ring(z.c) });
  for (const p of tr.paths) features.push({ k: p.k, c: ring(p.c) });
  const labels = tr.labels.map(l => ({ k: l.k, en: l.en, zh: l.zh, at: warp(...l.at) }));
  // Facilities found on the official map (scripts/sitemap/icons.py): toilets, first aid.
  const pois = (tr.pois || []).map(p => ({ k: p.k, at: warp(...p.at) }));

  const all = features.flatMap(f => f.c);
  const lats = all.map(p => p[0]), lons = all.map(p => p[1]);
  const out = {
    meta: {
      source: 'Simplified redraw of the official Wonderfruit 2026 festival map',
      sourceUrl: 'https://wonderfruit.co/2026/map',
      attribution: 'Map: simplified from the official Wonderfruit map',
      bbox: [Math.min(...lats), Math.min(...lons), Math.max(...lats), Math.max(...lons)],
      fit: { controls: C.length, rmsAffineM: +rms.toFixed(1), rmsWarpedM: +after.toFixed(1) },
      builtAt: new Date().toISOString(),
    },
    features, labels, pois,
  };
  if (features.length < 10 || !t.land.length) throw new Error('too few features');
  const json = JSON.stringify(out);
  fs.writeFileSync(OUT + '.tmp', json);
  fs.renameSync(OUT + '.tmp', OUT);
  log(`wrote ${path.relative(ROOT, OUT)}: ${features.length} features, ${labels.length} labels, ${pois.length} facilities, ${(json.length / 1024).toFixed(1)} KB`);
}

// Solve N·X = B for 3×3 N and 3×2 B (Gauss–Jordan with partial pivoting).
function solve3(N, B) {
  const M = N.map((r, i) => [...r, ...B[i]]);
  for (let c = 0; c < 3; c++) {
    let p = c; for (let r = c + 1; r < 3; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < 3; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let k = c; k < 5; k++) M[r][k] -= f * M[c][k]; }
  }
  return M.map((r, i) => [r[3] / r[i], r[4] / r[i]]);
}

try { main(); } catch (e) { log('FAILED, keeping previous basemap:', e.message); process.exit(1); }
