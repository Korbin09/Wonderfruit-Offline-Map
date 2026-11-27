#!/usr/bin/env node
// Build the offline basemap site/data/basemap.json from OpenStreetMap
// (© OpenStreetMap contributors, ODbL 1.0 — https://www.openstreetmap.org/copyright).
// We never cache OSM tiles; instead we take a small vector extract of the
// festival grounds (roads/tracks, water, woods, golf course, polo club) via the
// Overpass API, simplify it and ship it as ~10 KB of JSON drawn by the page as SVG.
// Run rarely (the land does not change); failure keeps the previous file.
//
//   node scripts/build-basemap.mjs            # query Overpass
//   node scripts/build-basemap.mjs FILE.json  # use a saved Overpass JSON response
//
// No dependencies; Node >= 20.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'site/data/basemap.json');
// south, west, north, east — Siam Country Club / Thai Polo grounds around the venues
const BBOX = [12.8950, 100.9975, 12.9045, 101.0080];
const OVERPASS = 'https://overpass-api.de/api/interpreter';
const QUERY = `[out:json][timeout:60];
(
  way(${BBOX})[highway];
  way(${BBOX})[natural~"^(water|wood)$"];
  way(${BBOX})[waterway];
  way(${BBOX})[leisure~"^(golf_course|sports_centre|park|pitch)$"];
  way(${BBOX})[landuse~"^(grass|forest|reservoir|basin)$"];
  relation(${BBOX})[natural=water];
);
out geom;`;

const log = (...a) => console.error('[basemap]', ...a);

function kindOf(t = {}) {
  if (t.natural === 'water' || ['reservoir', 'basin'].includes(t.landuse)) return 'water';
  if (t.waterway) return 'stream';
  if (t.natural === 'wood' || t.landuse === 'forest') return 'wood';
  if (t.leisure === 'golf_course') return 'golf';
  if (t.leisure || t.landuse === 'grass') return 'field';
  if (['primary', 'secondary', 'tertiary', 'unclassified', 'residential'].includes(t.highway)) return 'road';
  if (['service', 'track'].includes(t.highway)) return 'track';
  if (t.highway) return 'path';
  return null;
}

// Douglas–Peucker in local metres
const M_LAT = 110574, M_LON = 111320 * Math.cos(BBOX[0] * Math.PI / 180);
function simplify(pts, tol = 2) {
  if (pts.length < 3) return pts;
  const [f, l] = [pts[0], pts.at(-1)];
  if (f[0] === l[0] && f[1] === l[1] && pts.length > 4) { // closed ring: split in two halves
    const mid = pts.length >> 1;
    return [...simplify(pts.slice(0, mid + 1), tol).slice(0, -1), ...simplify(pts.slice(mid), tol)];
  }
  const xy = pts.map(([la, lo]) => [lo * M_LON, la * M_LAT]);
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = xy[a], [bx, by] = xy[b];
    const dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy) || 1;
    let best = -1, bi = -1;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs(dy * (xy[i][0] - ax) - dx * (xy[i][1] - ay)) / L;
      if (d > best) { best = d; bi = i; }
    }
    if (best > tol) { keep[bi] = 1; stack.push([a, bi], [bi, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

const r6 = x => Math.round(x * 1e6) / 1e6;
const geomOf = g => (g || []).filter(p => p && Number.isFinite(p.lat)).map(p => [r6(p.lat), r6(p.lon)]);

function build(osm) {
  const features = [];
  const add = (kind, name, pts) => {
    if (!kind || pts.length < 2) return;
    const closed = pts.length > 3 && pts[0][0] === pts.at(-1)[0] && pts[0][1] === pts.at(-1)[1];
    const area = closed && !['road', 'track', 'path', 'stream'].includes(kind);
    features.push({ k: kind, ...(name ? { n: name } : {}), ...(area ? { area: 1 } : {}), c: simplify(pts) });
  };
  for (const e of osm.elements || []) {
    const t = e.tags || {};
    const name = t['name:en'] || t.name || '';
    if (e.type === 'way') add(kindOf(t), ['golf', 'field', 'wood'].includes(kindOf(t)) ? name : '', geomOf(e.geometry));
    else if (e.type === 'relation') for (const m of e.members || []) if (m.role === 'outer') add(kindOf(t), '', geomOf(m.geometry));
  }
  const order = ['field', 'golf', 'wood', 'water', 'stream', 'path', 'track', 'road'];
  features.sort((a, b) => order.indexOf(a.k) - order.indexOf(b.k));
  return features;
}

async function main() {
  const prev = fs.existsSync(OUT);
  try {
    let osm;
    if (process.argv[2]) osm = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
    else {
      const res = await fetch(OVERPASS, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'wonderfruit-offline-guide (open-source static PWA)' },
        body: 'data=' + encodeURIComponent(QUERY),
        signal: AbortSignal.timeout(90_000),
      });
      if (!res.ok) throw new Error(`Overpass HTTP ${res.status}`);
      osm = await res.json();
    }
    const features = build(osm);
    if (features.length < 5) throw new Error(`only ${features.length} features`);
    const out = {
      meta: {
        attribution: '© OpenStreetMap contributors',
        license: 'ODbL 1.0',
        licenseUrl: 'https://www.openstreetmap.org/copyright',
        bbox: BBOX,
        builtAt: new Date().toISOString(),
        osmTimestamp: osm.osm3s?.timestamp_osm_base || null,
      },
      features,
    };
    const tmp = OUT + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(out));
    fs.renameSync(tmp, OUT);
    log(`ok: ${features.length} features, ${fs.statSync(OUT).size} bytes`);
  } catch (e) {
    log('FAILED:', e.message, prev ? '(kept previous basemap)' : '');
    process.exit(1);
  }
}
main();
