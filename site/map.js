'use strict';
// Map view, "what's on at time t", my next stops and clash comparison.
// Loaded after app.js (shares its globals: state, h, T, avatar, bioBlock, go…).
//
// Time model: every comparison uses absolute milliseconds parsed from the
// +07:00 ISO strings, so sets that cross midnight need no special casing and
// the phone's own time zone never matters. Display uses Bangkok wall-clock.

const MIN = 6e4, HOUR = 36e5;
const UNKNOWN_END_CAP = 3 * HOUR;   // a set without published end: assume ≤ 3 h
const NEXT_STOPS = 5;               // numbered venues in "my next stops"
const KIND_RANK = { set: 0, bookable: 1, hours: 2 };
const SVGNS = 'http://www.w3.org/2000/svg';

// My-location state (see “my location” below).
const loc = { id: null, fix: null, err: '', first: false, el: h('div', { class: 'locbar', hidden: '' }) };
const mapState = {
  mode: 'now',            // 'now' | '+30' | 'pick'
  pickDay: null, pickHM: '21:00',
  mine: false,            // "only my next stops"
  sel: '',                // selected venue id
  view: null,             // { cx, cy, w } in local metres
  svg: null, base: null, clashes: null, proj: null, fly: false,
};

// ---------- time ----------
// Absolute start/end for every session. A session without a published end is
// assumed to run until the next show at the same venue (at most 3 h) and is
// flagged _u so the UI says "end time not announced".
function prepTimes() {
  const { sessions } = state.data;
  const byV = {};
  sessions.forEach((s, i) => { s._i = i; s._s = Date.parse(s.start); if (s.v) (byV[s.v] ||= []).push(s); });
  for (const s of sessions) {
    s._u = !s.end;
    if (s.end) { s._e = Date.parse(s.end); continue; }
    const nxt = (byV[s.v] || []).filter(x => x !== s && x.kind !== 'hours' && x._s > s._s).reduce((m, x) => Math.min(m, x._s), Infinity);
    s._e = Math.min(s._s + UNKNOWN_END_CAP, nxt);
  }
  for (const l of Object.values(byV)) l.sort((a, b) => a._s - b._s || KIND_RANK[a.kind] - KIND_RANK[b.kind]);
  state.byVenue = byV;
  mapState.clashes = null;
}

const bkkIso = ms => new Date(ms + 7 * HOUR).toISOString();          // wall-clock in Bangkok (the Z is meaningless)
const clock = ms => bkkIso(ms).slice(11, 16);
const festDayOf = ms => new Date(ms + 7 * HOUR - state.data.meta.dayBoundaryHour * HOUR).toISOString().slice(0, 10);
function dur(min) {
  const m = Math.max(1, Math.round(min));
  if (m < 60) return T('durM', { m });
  return m % 60 ? T('durH', { h: Math.floor(m / 60), m: m % 60 }) : T('durH0', { h: m / 60 });
}
// "23:40" for today's festival day, else "12/5 Fri 18:00"
function whenText(ms, t) {
  return festDayOf(ms) === festDayOf(t) ? clock(ms) : `${dayLabel(festDayOf(ms), true)} ${clock(ms)}`;
}

function pickMs() {
  const day = mapState.pickDay || state.day;
  const hm = mapState.pickHM || '21:00';
  // Before the 06:00 boundary means the early hours after that festival day.
  const date = +hm.slice(0, 2) < state.data.meta.dayBoundaryHour ? new Date(Date.parse(day) + 864e5).toISOString().slice(0, 10) : day;
  return Date.parse(`${date}T${hm}:00+07:00`);
}
function mapTime() {
  if (mapState.mode === 'pick') return pickMs();
  return Date.now() + (mapState.mode === '+30' ? 30 * MIN : 0);
}
function festivalRange() {
  const ss = state.data.sessions.filter(s => s.kind !== 'hours');
  return [Math.min(...ss.map(s => s._s)), Math.max(...ss.map(s => s._e))];
}

// What is on at venue `vid` at time t.
function venueAt(vid, t) {
  const list = state.byVenue[vid] || [];
  const cur = list.filter(s => s._s <= t && t < s._e).sort((a, b) => KIND_RANK[a.kind] - KIND_RANK[b.kind] || a._s - b._s);
  const shows = cur.filter(s => s.kind !== 'hours');
  const upcoming = list.filter(s => s._s > t);
  const next = upcoming.find(s => s.kind !== 'hours') || upcoming[0] || null;
  const status = shows.length ? 'live' : cur.length ? 'open'
    : next && festDayOf(next._s) === festDayOf(t) ? 'gap' : 'idle';
  return { now: shows.length ? shows : cur, next, status };
}
const leftText = (s, t) => s._u ? T('endUnknown') : T('remaining', { d: dur((s._e - t) / MIN) });

// ---------- favourites: clashes & next stops ----------
// Overlap between favourite shows (not opening hours) of different artists.
function clashMap() {
  if (mapState.clashes) return mapState.clashes;
  const fav = state.data.sessions.filter(s => isFav(s) && s.kind !== 'hours').sort((a, b) => a._s - b._s);
  const out = new Map();
  const add = (x, y, min, maybe) => { if (!out.has(x._i)) out.set(x._i, []); out.get(x._i).push({ s: y, min, maybe }); };
  for (let i = 0; i < fav.length; i++) {
    for (let j = i + 1; j < fav.length && fav[j]._s < fav[i]._e; j++) {
      const a = fav[i], b = fav[j];
      if (a.a === b.a) continue;
      const min = Math.round((Math.min(a._e, b._e) - Math.max(a._s, b._s)) / MIN);
      if (min <= 0) continue;
      const maybe = a._u || b._u;
      add(a, b, min, maybe); add(b, a, min, maybe);
    }
  }
  for (const l of out.values()) l.sort((x, y) => y.min - x.min);
  return (mapState.clashes = out);
}
const clashesOf = s => (isFav(s) && s.kind !== 'hours' && clashMap().get(s._i)) || [];
const clashLabel = c => c.maybe ? T('maybeClash') : T('clash', { n: c.min });

// Favourite sessions still catchable at t (end > t), soonest first.
function myNext(t) {
  return state.data.sessions.filter(s => isFav(s) && s._e > t)
    .sort((a, b) => Math.max(a._s, t) - Math.max(b._s, t) || a._s - b._s);
}
function stopsOf(items) {
  const stops = [];
  for (const s of items) {
    if (stops.length >= NEXT_STOPS) break;
    if (!s.v || stops.some(x => x.v === s.v)) continue;
    stops.push({ v: s.v, s, n: stops.length + 1 });
  }
  return stops;
}

// ---------- geometry ----------
function projection() {
  if (mapState.proj) return mapState.proj;
  const vs = Object.values(state.data.venues).filter(v => v.geo);
  const lats = vs.map(v => v.lat), lons = vs.map(v => v.lon);
  const lat0 = (Math.min(...lats) + Math.max(...lats)) / 2, lon0 = (Math.min(...lons) + Math.max(...lons)) / 2;
  const kx = 111320 * Math.cos(lat0 * Math.PI / 180), ky = 110574;
  const P = (lat, lon) => [Math.round((lon - lon0) * kx * 10) / 10, Math.round(-(lat - lat0) * ky * 10) / 10];
  const xs = vs.map(v => P(v.lat, v.lon));
  const fit = xs.length ? { x0: Math.min(...xs.map(p => p[0])), x1: Math.max(...xs.map(p => p[0])), y0: Math.min(...xs.map(p => p[1])), y1: Math.max(...xs.map(p => p[1])) }
    : { x0: -300, x1: 300, y0: -300, y1: 300 };
  // Pan limits: the whole drawn site (basemap bbox), never less than the stages.
  const bb = mapState.base?.meta?.bbox;
  const lim = { ...fit };
  if (bb) {
    const [a, b] = [P(bb[0], bb[1]), P(bb[2], bb[3])];
    lim.x0 = Math.min(lim.x0, a[0]); lim.x1 = Math.max(lim.x1, b[0]);
    lim.y0 = Math.min(lim.y0, b[1]); lim.y1 = Math.max(lim.y1, a[1]);
  }
  lim.wMax = Math.max(lim.x1 - lim.x0, lim.y1 - lim.y0) + 200;
  return (mapState.proj = { P, fit, lim });
}
const pathD = (pts, close) => pts.map(([la, lo], i) => (i ? 'L' : 'M') + projection().P(la, lo).join(',')).join('') + (close ? 'Z' : '');
function sv(tag, attrs, ...kids) {
  const el = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs || {})) if (v != null && v !== false) el.setAttribute(k, v);
  for (const c of kids.flat(Infinity)) if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c)));
  return el;
}

// Short map label: drop sponsor / artist credits and Thai duplicates.
const shortName = n => n.replace(/\s+(presented with|with|by)\s.*$/i, '').replace(/\s+[\u0E00-\u0E7F].*$/, '').replace(/^Wonderness\s+(?=\S)/, '');
// Marker tier: 1 = main stage (label always), 2 = programmed venue (label when zoomed), 3 = minor (small dot).
function venueTiers() {
  const sets = {}, all = {};
  for (const s of state.data.sessions) if (s.v) { all[s.v] = (all[s.v] || 0) + 1; if (s.kind === 'set') sets[s.v] = (sets[s.v] || 0) + 1; }
  return id => (sets[id] || 0) >= 11 ? 1 : (sets[id] || 0) >= 4 || (all[id] || 0) >= 20 ? 2 : 3;
}

// Facility symbols (drawn at r≈7 CSS px). Order = legend order.
const POI_SYM = {
  wc: () => [sv('circle', { r: 7 }), sv('text', { y: 2.4 }, 'WC')],
  med: () => [sv('circle', { r: 7 }), sv('path', { d: 'M-1.6-4.5h3.2v2.9h2.9v3.2h-2.9v2.9h-3.2v-2.9h-2.9v-3.2h2.9z' })],
  water: () => [sv('circle', { r: 6.5 }), sv('path', { d: 'M0-4.2C1.6-1.8 3-.4 3 1.3A3 3 0 0 1-3 1.3C-3-.4-1.6-1.8 0-4.2z' })],
  atm: () => [sv('circle', { r: 7.5 }), sv('text', { y: 1.9 }, 'ATM')],
  info: () => [sv('circle', { r: 7 }), sv('text', { y: 3.2 }, 'i')],
};
const POI_KEY = { wc: 'legendWc', med: 'legendMed', water: 'legendWater', atm: 'legendAtm', info: 'legendInfo' };

function buildSvg() {
  const { P } = projection();
  const bm = mapState.base?.features || [];
  const svg = sv('svg', { class: 'map', role: 'img', 'aria-label': T('tabMap') });
  const g = sv('g', { class: 'bm' });
  for (const f of bm) g.append(sv('path', { class: 'bm-' + f.k + (f.area ? ' area' : '') + (f.tone ? ' tone' + f.tone : ''), d: pathD(f.c, f.area), 'vector-effect': 'non-scaling-stroke' }));
  // Venues that give their name to a district: at overview zoom the district label stands in for the stage label.
  const distOf = new Set(bm.filter(f => f.k === 'dist' && f.v).map(f => f.v));
  // Place names from the official map (camps, gates, parking): constant on-screen size like markers.
  const names = sv('g', { class: 'bmnames' });
  const place = (k, en, zh, la, lo) => { const [x, y] = P(la, lo); names.append(sv('text', { class: 'pl pl-' + k, 'data-x': x, 'data-y': y, 'data-en': en, 'data-zh': zh })); };
  for (const f of bm) if (f.en && f.at) place(f.k, f.en, f.zh, ...f.at);
  else if (f.en) {
    const xs = f.c.map(p => p[0]), ys = f.c.map(p => p[1]);
    place(f.k, f.en, f.zh, xs.reduce((a, b) => a + b) / xs.length, ys.reduce((a, b) => a + b) / ys.length);
  }
  for (const l of mapState.base?.labels || []) place(l.k, l.en, l.zh, ...l.at);
  // Facilities from the official map: small fixed-size symbols, not tappable.
  const pois = sv('g', { class: 'pois' });
  for (const p of mapState.base?.pois || []) {
    if (!POI_SYM[p.k]) continue;
    const [x, y] = P(...p.at);
    pois.append(sv('g', { class: 'poi poi-' + p.k, 'data-x': x, 'data-y': y }, POI_SYM[p.k]()));
  }
  const tier = venueTiers();
  const polys = sv('g', { class: 'vpolys' });
  const marks = sv('g', { class: 'marks' });
  const routeLine = sv('polyline', { class: 'route', 'vector-effect': 'non-scaling-stroke' });
  for (const [id, v] of Object.entries(state.data.venues)) {
    if (!v.geo) continue;
    if (v.poly) polys.append(sv('path', { class: 'vp', 'data-v': id, d: pathD(v.poly, true), 'vector-effect': 'non-scaling-stroke' }));
    const [x, y] = P(v.lat, v.lon);
    const nm = shortName(v.name) || v.name;
    marks.append(sv('g', { class: 'mk t' + tier(id), 'data-t': tier(id), 'data-v': id, 'data-x': x, 'data-y': y, 'data-dist': distOf.has(v.name) ? 1 : null },
      sv('circle', { class: 'hit', r: 16 }),
      sv('circle', { class: 'ring', r: 12 }),
      sv('circle', { class: 'dot', r: 5 }),
      sv('text', { class: 'num', y: 4 }),
      sv('text', { class: 'lbl', x: 10, y: 4 }, nm.length > 22 ? nm.slice(0, 21) + '…' : nm)));
  }
  // Main stages draw on top of minor ones.
  [...marks.children].sort((a, b) => b.dataset.t - a.dataset.t).forEach(m => marks.append(m));
  // My location (drawn on top, never intercepts taps): accuracy circle, straight line to the selected stage, dot.
  const me = sv('g', { class: 'me', hidden: '' },
    sv('circle', { class: 'acc', r: 0, 'vector-effect': 'non-scaling-stroke' }),
    sv('line', { class: 'beeline', 'vector-effect': 'non-scaling-stroke' }),
    sv('g', { class: 'medot' },
      // heading: a soft beam + arrow tip, rotated to the phone's compass / walking direction
      sv('g', { class: 'hdg', hidden: '' }, sv('path', { class: 'beam', d: 'M0 0L-16-36A40 40 0 0 1 16-36Z' }), sv('path', { class: 'tip', d: 'M0-23L-7-12H7Z' })),
      sv('circle', { class: 'halo', r: 11 }), sv('circle', { r: 6 })));
  const hd = mapState.hd && hdLayer();
  svg.classList.toggle('raster', rasterOn());
  svg.append(g, ...(hd ? [hd] : []), polys, names, pois, routeLine, marks, me);
  attachPanZoom(svg);
  return svg;
}

// High-res raster: an overview image plus tiles of the level matching the screen, loaded on demand.
function hdLayer() {
  const { P } = projection(), b = mapState.hd.bounds;
  const [xa, ya] = P(b[0], b[1]), [xb, yb] = P(b[2], b[3]);
  mapState.hdBox = { xa, ya, xb, yb };
  return sv('g', { class: 'hd' },
    sv('image', { href: 'data/hd/' + mapState.hd.overview.file, x: xa, y: ya, width: xb - xa, height: yb - ya, preserveAspectRatio: 'none' }),
    sv('g', { class: 'tiles' }));
}
function updateTiles(svg, v, hgt, k) {
  const g = svg.querySelector('.hd .tiles');
  if (!g) return;
  const want = new Set();
  if (rasterOn()) {
    const hd = mapState.hd, { xa, ya, xb } = mapState.hdBox, dev = k / (window.devicePixelRatio || 1);
    const ovm = (xb - xa) / hd.overview.w;
    // coarsest level that is still about as sharp as the screen (else the finest)
    const lv = [...hd.levels].sort((a, b) => b.mpp - a.mpp).find(l => (xb - xa) / l.w <= dev * 1.25) || hd.levels[0];
    const m = (xb - xa) / lv.w;
    if (dev < ovm * 0.9) {
      const ts = hd.tile * m, x0 = v.cx - v.w / 2, y0 = v.cy - hgt / 2;
      const c0 = Math.max(0, Math.floor((x0 - xa) / ts)), c1 = Math.min(lv.cols - 1, Math.floor((x0 + v.w - xa) / ts));
      const r0 = Math.max(0, Math.floor((y0 - ya) / ts)), r1 = Math.min(lv.rows - 1, Math.floor((y0 + hgt - ya) / ts));
      if ((c1 - c0 + 1) * (r1 - r0 + 1) <= 120) for (let c = c0; c <= c1; c++) for (let r = r0; r <= r1; r++) {
        const key = `${lv.z}/${c}_${r}`;
        want.add(key);
        if (!g.querySelector(`[data-k="${key}"]`)) {
          const w = Math.min(hd.tile, lv.w - c * hd.tile) * m, ht = Math.min(hd.tile, lv.h - r * hd.tile) * m;
          g.append(sv('image', { 'data-k': key, href: `data/hd/${key}.webp`, x: xa + c * ts, y: ya + r * ts, width: w + .05, height: ht + .05, preserveAspectRatio: 'none' }));
        }
      }
    }
  }
  for (const im of [...g.children]) if (!want.has(im.dataset.k)) im.remove();
}

// ---------- view box / pan / zoom ----------
function fitView() {
  const { fit } = projection();
  return { cx: (fit.x0 + fit.x1) / 2, cy: (fit.y0 + fit.y1) / 2, w: Math.max(fit.x1 - fit.x0, fit.y1 - fit.y0) + 120 };
}
function clampView(v) {
  const { lim } = projection();
  v.w = Math.min(lim.wMax, Math.max(70, v.w));
  v.cx = Math.min(lim.x1 + 100, Math.max(lim.x0 - 100, v.cx));
  v.cy = Math.min(lim.y1 + 100, Math.max(lim.y0 - 100, v.cy));
  return v;
}
function applyView() {
  const svg = mapState.svg;
  if (!svg || !svg.isConnected) return;
  const r = svg.getBoundingClientRect();
  if (!r.width) return;
  const v = clampView(mapState.view ||= fitView());
  const hgt = v.w * r.height / r.width;
  svg.setAttribute('viewBox', `${v.cx - v.w / 2} ${v.cy - hgt / 2} ${v.w} ${hgt}`);
  const k = v.w / r.width; // metres per CSS px: markers keep a constant on-screen size
  for (const m of svg.querySelectorAll('.mk, .pl, .poi, .medot')) m.setAttribute('transform', `translate(${m.dataset.x},${m.dataset.y}) scale(${k})`);
  svg.dataset.z = v.w < 260 ? '3' : v.w < 520 ? '2' : v.w < 1100 ? '1' : '0';
  updateTiles(svg, v, hgt, k);
  declutter(svg, v, r, k);
}
// Hide stage labels that would overlap a more important one (approximate boxes, no layout reads).
function declutter(svg, v, r, k) {
  const z = +svg.dataset.z, x0 = v.cx - v.w / 2, y0 = v.cy - v.w * r.height / r.width / 2;
  const fs = z <= 1 ? 11 : 12, cands = [], placed = [];
  // District names (shown at z 0–1) block stage labels underneath them.
  if (z <= 1) for (const t of svg.querySelectorAll('.pl-dist')) {
    const sx = (t.dataset.x - x0) / k, sy = (t.dataset.y - y0) / k, hw = t.textContent.length * 4.6;
    placed.push([sx - hw, sy - 11, sx + hw, sy + 4]);
  }
  for (const m of svg.querySelectorAll('.mk')) {
    const c = m.classList, t = +m.dataset.t;
    const pri = c.contains('sel') || c.contains('stop') ? 0 : c.contains('live') && z >= 2 ? 1 : t === 1 ? 2 : t === 2 && z >= 2 ? 3 : z >= 3 ? 4 : -1;
    const lbl = m.querySelector('.lbl');
    lbl.classList.remove('hid');
    if (pri < 0) continue;
    if (pri > 1 && z <= 1 && m.dataset.dist) { lbl.classList.add('hid'); continue; }
    const sx = (m.dataset.x - x0) / k, sy = (m.dataset.y - y0) / k;
    cands.push({ lbl, pri, b: [sx + 8, sy - fs * .8, sx + 10 + lbl.textContent.length * fs * .56, sy + fs * .45] });
  }
  cands.sort((a, b) => a.pri - b.pri);
  for (const c of cands) {
    if (c.pri > 0 && placed.some(p => c.b[0] < p[2] && p[0] < c.b[2] && c.b[1] < p[3] && p[1] < c.b[3])) c.lbl.classList.add('hid');
    else placed.push(c.b);
  }
}
function centreOn(vid) {
  const v = state.data.venues[vid];
  if (!v?.geo) return;
  const [x, y] = projection().P(v.lat, v.lon);
  mapState.view = clampView({ cx: x, cy: y, w: Math.min(mapState.view?.w || 400, 320) });
  // Location on: frame both "me" and the stage so the straight-line guide is visible end to end.
  if (loc.fix && onSite()) {
    const [mx, my] = projection().P(loc.fix.lat, loc.fix.lon), box = mapState.svg?.getBoundingClientRect();
    const asp = box?.width && box.height ? box.width / box.height : .8;
    const w = Math.max(320, Math.abs(mx - x) * 1.35 + 80, (Math.abs(my - y) * 1.35 + 80) * asp);
    mapState.view = clampView({ cx: (x + mx) / 2, cy: (y + my) / 2, w: Math.min(w, projection().lim.wMax) });
  }
  applyView();
}
function zoomBy(f, ax, ay) { // ax/ay: anchor in metres (default: centre)
  const v = mapState.view;
  const nw = Math.min(projection().lim.wMax, Math.max(70, v.w * f)), s = nw / v.w;
  if (ax != null) { v.cx = ax + (v.cx - ax) * s; v.cy = ay + (v.cy - ay) * s; }
  v.w = nw; applyView();
}

function attachPanZoom(svg) {
  const pts = new Map();
  let base = null, moved = false, downEl = null, downAt = null, raf = 0;
  const rect = () => svg.getBoundingClientRect();
  const snap = () => { base = { v: { ...mapState.view }, pts: new Map([...pts].map(([k, p]) => [k, [...p]])) }; };
  const schedule = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; applyView(); }); };
  svg.addEventListener('pointerdown', e => {
    if (e.isPrimary) pts.clear(); // a new gesture: forget pointers whose 'up' we never saw
    if (!pts.size) { moved = false; downEl = e.target; downAt = [e.clientX, e.clientY]; }
    pts.set(e.pointerId, [e.clientX, e.clientY]);
    try { svg.setPointerCapture(e.pointerId); } catch {}
    snap();
  });
  svg.addEventListener('pointermove', e => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, [e.clientX, e.clientY]);
    if (downAt && Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 6) moved = true;
    if (!moved) return;
    const r = rect(), b = base.v, k0 = b.w / r.width;
    const ids = [...pts.keys()].filter(id => base.pts.has(id));
    if (ids.length === 1) {
      const [p, q] = [pts.get(ids[0]), base.pts.get(ids[0])];
      mapState.view = { ...b, cx: b.cx - (p[0] - q[0]) * k0, cy: b.cy - (p[1] - q[1]) * k0 };
    } else if (ids.length >= 2) {
      const [a1, b1] = [base.pts.get(ids[0]), base.pts.get(ids[1])], [a2, b2] = [pts.get(ids[0]), pts.get(ids[1])];
      const d0 = Math.hypot(a1[0] - b1[0], a1[1] - b1[1]) || 1, d1 = Math.hypot(a2[0] - b2[0], a2[1] - b2[1]) || 1;
      const m0 = [(a1[0] + b1[0]) / 2 - r.left - r.width / 2, (a1[1] + b1[1]) / 2 - r.top - r.height / 2];
      const m1 = [(a2[0] + b2[0]) / 2 - r.left - r.width / 2, (a2[1] + b2[1]) / 2 - r.top - r.height / 2];
      const anchor = [b.cx + m0[0] * k0, b.cy + m0[1] * k0];
      const w = Math.min(projection().lim.wMax, Math.max(70, b.w * d0 / d1)), k1 = w / r.width;
      mapState.view = { w, cx: anchor[0] - m1[0] * k1, cy: anchor[1] - m1[1] * k1 };
    }
    schedule();
  });
  const up = e => {
    if (!pts.has(e.pointerId)) return;
    pts.delete(e.pointerId);
    if (pts.size) { snap(); return; }
    if (!moved && e.type === 'pointerup') {
      const vid = downEl?.closest?.('[data-v]')?.dataset.v;
      if (vid) selectVenue(vid, false);
    }
  };
  svg.addEventListener('pointerup', up);
  svg.addEventListener('pointercancel', up);
  svg.addEventListener('wheel', e => {
    e.preventDefault();
    const r = rect(), v = mapState.view, k = v.w / r.width;
    zoomBy(Math.exp(e.deltaY * 0.0015), v.cx + (e.clientX - r.left - r.width / 2) * k, v.cy + (e.clientY - r.top - r.height / 2) * k);
  }, { passive: false });
}

function selectVenue(vid, centre) {
  mapState.fly = !!centre;
  const target = '#map/' + vid;
  if (location.hash === target) { if (centre) centreOn(vid); return; }
  location.replace(target); // stays one history entry; route() redraws
}

// ---------- map page ----------
async function loadBasemap() {
  if (mapState.base) return;
  try { mapState.base = await getJSON('data/basemap.json'); } catch { mapState.base = { features: [] }; }
  mapState.proj = null; // pan limits depend on the basemap extent
  // Optional high-resolution raster of the official map (LOCAL PREVIEW ONLY: produced by
  // scripts/sitemap/warp-raster.py into the gitignored data/hd/, never deployed). Absent → vector map.
  try {
    const r = await fetch('data/hd/index.json');
    const j = r.ok && /json/.test(r.headers.get('content-type') || '') ? await r.json() : null;
    mapState.hd = j?.levels?.length && j.bounds ? j : null;
  } catch { mapState.hd = null; }
}
const rasterOn = () => !!mapState.hd && localStorage.getItem('wf-raster') !== '0';

function timeControls(t) {
  const btn = (mode, label) => h('button', { type: 'button', 'aria-pressed': String(mapState.mode === mode), 'data-mode': mode,
    onclick: () => { mapState.mode = mode; renderMap(); } }, label);
  const [lo, hi] = festivalRange();
  const outside = t < lo - 6 * HOUR || t > hi;
  return h('div', { class: 'mapctl' },
    h('div', { class: 'seg' }, btn('now', T('tNow')), btn('+30', T('t30')), btn('pick', T('tPick'))),
    mapState.mode === 'pick' && h('div', { class: 'pick' },
      h('select', { id: 'pick-day', 'aria-label': T('tPick'), onchange: e => { mapState.pickDay = e.target.value; renderMap(); } },
        state.data.meta.festivalDays.map(d => h('option', { value: d, selected: d === (mapState.pickDay || state.day) }, dayLabel(d, true)))),
      h('input', { id: 'pick-time', type: 'time', step: 300, value: mapState.pickHM,
        onchange: e => { if (e.target.value) { mapState.pickHM = e.target.value; renderMap(); } } })),
    h('p', { class: 'tline' }, h('b', null, `${dayLabel(festDayOf(t), true)} · ${clock(t)}`),
      ` ${T('bkkTime')}`, dateOf(bkkIso(t)) !== festDayOf(t) ? h('span', { class: 'tag nd' }, T('afterMidnightShort')) : null),
    outside && h('p', { class: 'hint small' }, T('outsideFestival')),
    h('label', { class: 'check mine' }, h('input', { type: 'checkbox', id: 'mine', checked: mapState.mine,
      onchange: e => { mapState.mine = e.target.checked; renderMap(); } }), ' ', T('myNextOnly')));
}

function sessRow(s, t, opts = {}) {
  const a = state.data.artists[s.a];
  const live = s._s <= t && t < s._e;
  const info = live ? leftText(s, t) : s._s > t ? T('startsIn', { d: dur((s._s - t) / MIN) }) : '';
  const clashes = opts.clash ? clashesOf(s) : [];
  return h('div', { class: 'srow' + (live ? ' live' : ''), role: 'link', tabindex: '0', 'data-a': s.a,
    onclick: () => go('#a/' + s.a), onkeydown: e => { if (e.key === 'Enter') go('#a/' + s.a); } },
    opts.n && h('span', { class: 'stopn' }, opts.n),
    avatar(s.a),
    h('div', { class: 'body' },
      h('div', { class: 'name' }, a.name),
      h('div', { class: 'when' }, s.allDay ? T('allDay') : `${whenText(s._s, t)}–${s._u ? '?' : clock(s._e)}`,
        s.kind !== 'set' && h('span', { class: 'tag' }, T('kind.' + s.kind)),
        live && h('span', { class: 'tag now' }, T('now'))),
      info && h('div', { class: 'left' + (live ? ' hot' : '') }, info),
      opts.venue && s.v && h('button', { class: 'where', type: 'button', onclick: e => { e.stopPropagation(); selectVenue(s.v, true); } },
        '⌖ ', state.data.venues[s.v].name),
      clashes.map(c => h('div', { class: 'clash' },
        h('span', null, c.maybe ? T('maybeClashWith', { name: state.data.artists[c.s.a].name })
          : T('clashWith', { name: state.data.artists[c.s.a].name, n: c.min })),
        h('button', { type: 'button', class: 'linkish', onclick: e => { e.stopPropagation(); go(`#cmp/${s.a}/${c.s.a}`); } }, T('compare'))))),
    starBtn(s));
}

function venuePanel(vid, t) {
  const v = state.data.venues[vid];
  if (!v) return null;
  const st = venueAt(vid, t);
  let status;
  if (st.status === 'live') status = h('span', { class: 'tag now' }, T('now'));
  else if (st.status === 'open') status = h('span', { class: 'tag' }, T('openNow'));
  else if (st.status === 'gap') status = h('span', { class: 'tag' }, T('gapNext', { d: dur((st.next._s - t) / MIN) }));
  else {
    const ranToday = (state.byVenue[vid] || []).some(s => s._e <= t && festDayOf(s._s) === festDayOf(t));
    status = h('span', { class: 'tag' }, !st.next ? T('noMore') : ranToday ? T('doneToday') : T('notYet'));
  }
  const bioOf = st.now.find(s => s.kind !== 'hours') || st.next || st.now[0];
  const a = bioOf && state.data.artists[bioOf.a];
  const bios = a && bioView(a, bioOf.a);
  const fd = festDayOf(t);
  return h('section', { class: 'vpanel', id: 'vpanel', 'data-v': vid },
    h('div', { class: 'vhead' },
      h('h2', null, v.name), status,
      h('button', { class: 'x', type: 'button', 'aria-label': T('close'), onclick: () => { location.replace('#map'); } }, '×')),
    !v.geo && h('p', { class: 'small muted' }, T('geoMissing')),
    st.now.length ? [h('h3', null, T('nowPlaying')), st.now.map(s => sessRow(s, t, { clash: true }))]
      : h('p', { class: 'small muted' }, T('nothingHere')),
    st.next && [h('h3', null, T('nextUp')), sessRow(st.next, t, { clash: true })],
    bios ? h('details', { class: 'vbio' }, h('summary', null, T('bioOf', { name: a.name })), bios) : null,
    h('div', { class: 'links' },
      h('button', { type: 'button', class: 'linkbtn', onclick: () => {
        state.venue = vid;
        if (state.data.meta.festivalDays.includes(fd)) state.day = fd;
        clearSearch(); go(''); renderVenues(); renderList(); state.listScroll = 0; scrollTo(0, 0);
      } }, T('viewInSchedule'))));
}

function onNowList(t) {
  const rows = [];
  for (const [id, v] of Object.entries(state.data.venues)) {
    const st = venueAt(id, t);
    if (st.status !== 'live') continue;
    rows.push({ id, v, s: st.now[0], st });
  }
  rows.sort((a, b) => a.v.name.localeCompare(b.v.name));
  const noGeo = Object.entries(state.data.venues).filter(([, v]) => !v.geo);
  return h('section', { class: 'onnow' },
    h('h3', null, T('onNow'), h('span', { class: 'muted small' }, ` · ${rows.length}`)),
    rows.length ? h('ul', { class: 'vlist' }, rows.map(r => h('li', null,
      h('button', { type: 'button', 'data-v': r.id, onclick: () => { selectVenue(r.id, true); } },
        h('b', null, r.v.name), r.v.geo ? '' : h('span', { class: 'tag' }, T('geoMissingShort')),
        h('span', null, state.data.artists[r.s.a].name + (r.st.now.length > 1 ? ` +${r.st.now.length - 1}` : '')),
        h('span', { class: 'muted' }, leftText(r.s, t))))))
      : h('p', { class: 'small muted' }, T('nothingOn')),
    noGeo.length ? h('p', { class: 'small muted' }, `${T('geoMissing')}: `, noGeo.map(([, v]) => v.name).join(' · ')) : null);
}

function myNextList(t, items, stops) {
  if (!state.data.sessions.some(isFav)) return h('section', { class: 'onnow' }, h('h3', null, T('myNext')), h('p', { class: 'small muted' }, T('noFavs')));
  const shown = items.slice(0, 20);
  const nOf = s => stops.find(x => x.s === s)?.n;
  return h('section', { class: 'onnow mine' },
    h('h3', null, T('myNext'), h('span', { class: 'muted small' }, ` · ${items.length}`)),
    shown.length ? shown.map(s => sessRow(s, t, { venue: true, clash: true, n: nOf(s) }))
      : h('p', { class: 'small muted' }, T('noFavsLeft')));
}

function updateMarks(t, stops) {
  const svg = mapState.svg;
  const stopN = new Map(stops.map(x => [x.v, x.n]));
  for (const m of svg.querySelectorAll('.mk')) {
    const id = m.dataset.v, st = venueAt(id, t).status;
    const n = stopN.get(id);
    m.setAttribute('class', `mk t${m.dataset.t} ${st}${id === mapState.sel ? ' sel' : ''}${n ? ' stop' : ''}`);
    m.querySelector('.num').textContent = n || '';
  }
  for (const p of svg.querySelectorAll('.vp')) p.classList.toggle('sel', p.dataset.v === mapState.sel);
  svg.classList.toggle('mine', mapState.mine);
  for (const p of svg.querySelectorAll('.pl')) p.textContent = p.dataset[state.lang === 'zh' ? 'zh' : 'en'];
  const { P } = projection();
  const pts = stops.map(x => state.data.venues[x.v]).filter(v => v.geo).map(v => P(v.lat, v.lon).join(','));
  svg.querySelector('.route').setAttribute('points', mapState.mine && pts.length > 1 ? pts.join(' ') : '');
}

async function renderMap() {
  await loadBasemap();
  const view = $('#map-view');
  const t = mapTime();
  if (!mapState.pickDay) mapState.pickDay = state.day;
  const items = mapState.mine ? myNext(t) : [];
  const stops = mapState.mine ? stopsOf(items) : [];
  // The map box is built once and never detached, so a re-render (minute tick,
  // time change) can't interrupt a pan/pinch/tap in progress.
  if (!mapState.svg || !view.querySelector('.mapbox')) {
    mapState.svg = buildSvg();
    view.replaceChildren(h('div', { class: 'ctlwrap' }), mapBox(), loc.el, h('div', { class: 'below' }));
  }
  view.querySelector('.legend').replaceWith(legend());
  view.querySelector('.ctlwrap').replaceChildren(timeControls(t));
  view.querySelector('.below').replaceChildren(
    facilityKey(),
    mapState.sel ? venuePanel(mapState.sel, t) : h('p', { class: 'small muted tapnote' }, T('tapStage')),
    mapState.mine ? myNextList(t, items, stops) : onNowList(t),
    h('p', { class: 'small muted geo-note' }, T('geoNote')));
  updateMarks(t, stops);
  updateLoc();
  applyView();
  if (mapState.fly && mapState.sel) centreOn(mapState.sel);
  mapState.fly = false;
}

function mapBox() {
  return h('div', { class: 'mapbox' },
    mapState.svg,
    h('div', { class: 'zoom' },
      h('button', { type: 'button', 'aria-label': T('zoomIn'), onclick: () => zoomBy(1 / 1.6) }, '+'),
      h('button', { type: 'button', 'aria-label': T('zoomOut'), onclick: () => zoomBy(1.6) }, '−'),
      h('button', { type: 'button', 'aria-label': T('resetView'), onclick: () => { mapState.view = fitView(); applyView(); } }, '⤢'),
      h('button', { type: 'button', class: 'locbtn', 'aria-label': T('locBtn'), title: T('locBtn'), onclick: locate },
        sv('svg', { viewBox: '-12 -12 24 24', width: 18, height: 18, 'aria-hidden': 'true' },
          sv('circle', { r: 6.5, fill: 'none', stroke: 'currentColor', 'stroke-width': 2 }), sv('circle', { r: 2.6, fill: 'currentColor' }),
          sv('path', { d: 'M0-11v4M0 7v4M-11 0h4M7 0h4', stroke: 'currentColor', 'stroke-width': 2 })))),
    mapState.hd && h('button', { type: 'button', class: 'rastbtn' + (rasterOn() ? ' on' : ''), 'aria-pressed': String(rasterOn()), title: T('rasterToggle'), onclick: e => {
      localStorage.setItem('wf-raster', rasterOn() ? '0' : '1');
      const b = e.currentTarget;
      mapState.svg.classList.toggle('raster', rasterOn());
      b.classList.toggle('on', rasterOn()); b.setAttribute('aria-pressed', String(rasterOn()));
      b.closest('.mapbox').querySelector('.attrib a').textContent = T(rasterOn() ? 'mapSrcHd' : 'mapSrc');
      applyView();
    } }, T('rasterBtn')),
    h('div', { class: 'attrib' }, h('a', { href: 'https://wonderfruit.co/2026/map', rel: 'noopener', target: '_blank' }, T(rasterOn() ? 'mapSrcHd' : 'mapSrc'))),
    h('div', { class: 'legend' }));
}
function legend() {
  return h('div', { class: 'legend' },
      h('span', null, h('i', { class: 'lg live' }), T('legendLive')),
      h('span', null, h('i', { class: 'lg open' }), T('legendOpen')),
      h('span', null, h('i', { class: 'lg idle' }), T('legendIdle')),
      mapState.mine && h('span', null, h('i', { class: 'lg stop' }), T('legendStop')));
}
// Facility key under the map: tiny SVG copies of the map symbols.
function facilityKey() {
  const have = new Set((mapState.base?.pois || []).map(p => p.k));
  const ks = Object.keys(POI_SYM).filter(k => have.has(k));
  return ks.length ? h('div', { class: 'fkey' }, ks.map(k => h('span', null,
    sv('svg', { class: 'poi-' + k, viewBox: '-8 -8 16 16', width: 16, height: 16, 'aria-hidden': 'true' }, POI_SYM[k]()), T(POI_KEY[k])))) : null;
}

// ---------- my location: straight-line guidance (no walking routes) ----------
// There is no verified, connected walking network for the festival site (the official map is
// illustrated; OSM only has a few farm tracks), so we only show direction + straight-line distance.
// Everything here is optional: denial, no signal or being off site never affect the map or timetable.
const geoOK = () => 'geolocation' in navigator && window.isSecureContext !== false;
// ---------- heading (direction arrow) ----------
// Compass first: iOS gives webkitCompassHeading (needs a permission prompt from a tap),
// Chrome/Android gives deviceorientationabsolute (alpha counter-clockwise from north).
// Without a compass, the GPS course is used while walking (speed ≥ 0.7 m/s).
const hdg = { deg: null, src: '', at: 0, on: false, raf: 0, key: '' };
const ORIENT = 'ondeviceorientationabsolute' in window ? 'deviceorientationabsolute' : 'deviceorientation';
function onOrient(e) {
  let d = null;
  if (typeof e.webkitCompassHeading === 'number' && e.webkitCompassHeading >= 0) d = e.webkitCompassHeading;
  else if (e.absolute && e.alpha != null) d = 360 - e.alpha;
  if (d == null || isNaN(d)) return;
  setHeading(d + (screen.orientation?.angle ?? window.orientation ?? 0), 'compass');
}
function startCompass() { // must run inside the tap handler (iOS permission)
  if (hdg.on || !window.DeviceOrientationEvent) return;
  hdg.on = true;
  // Always listen (no events arrive without permission); iOS additionally needs the prompt.
  // Recent Chrome also has requestPermission() but may answer 'prompt', so don't gate on it.
  addEventListener(ORIENT, onOrient);
  const P = DeviceOrientationEvent.requestPermission;
  if (typeof P === 'function') P.call(DeviceOrientationEvent).catch(() => {});
}
function stopCompass() {
  removeEventListener(ORIENT, onOrient);
  Object.assign(hdg, { on: false, deg: null, src: '', key: '' });
}
function setHeading(d, src) {
  if (src === 'gps' && hdg.src === 'compass' && Date.now() - hdg.at < 3000) return; // compass wins while it's alive
  hdg.deg = ((d % 360) + 360) % 360; hdg.src = src; hdg.at = Date.now();
  if (!hdg.raf) hdg.raf = requestAnimationFrame(() => { hdg.raf = 0; drawHeading(); });
}
function drawHeading() {
  const g = mapState.svg?.querySelector('.medot .hdg');
  if (g) {
    g.toggleAttribute('hidden', hdg.deg == null);
    if (hdg.deg != null) g.setAttribute('transform', `rotate(${hdg.deg.toFixed(1)})`);
  }
  if (relKey() !== hdg.key) updateLoc(); // only re-render the text when "ahead / left / …" changes
}
function relTo() { // stage bearing relative to the heading, 8 buckets (0 = straight ahead), or null
  const f = loc.fix, v = mapState.sel && state.data.venues[mapState.sel];
  if (hdg.deg == null || !f || !v?.geo || !onSite()) return null;
  const [x, y] = projection().P(f.lat, f.lon), [vx, vy] = projection().P(v.lat, v.lon);
  const b = Math.atan2(vx - x, -(vy - y)) * 180 / Math.PI;
  return Math.round((((b - hdg.deg) % 360) + 360) % 360 / 45) % 8;
}
const relKey = () => { const r = relTo(); return r == null ? '' : hdg.src + r; };

function locate() {
  startCompass();
  if (loc.id != null) { if (loc.fix && onSite()) centreOnMe(); return; }
  if (!geoOK()) { loc.err = 'unsupported'; updateLoc(); return; }
  loc.err = ''; loc.first = true;
  loc.id = navigator.geolocation.watchPosition(p => {
    const c = p.coords;
    loc.fix = { lat: c.latitude, lon: c.longitude, acc: Math.max(1, c.accuracy || 0), at: Date.now() };
    loc.err = '';
    if (c.heading != null && !isNaN(c.heading) && c.speed >= .7) setHeading(c.heading, 'gps');
    else if (hdg.src === 'gps') hdg.deg = null; // stopped walking and no compass
    if (loc.first) { loc.first = false; if (onSite()) centreOnMe(); }
    updateLoc();
  }, e => {
    loc.err = e.code === 1 ? 'denied' : e.code === 3 ? 'timeout' : 'unavailable';
    if (e.code === 1) stopLoc(true); else updateLoc(); // no signal: keep watching, keep the last fix
  }, { enableHighAccuracy: true, maximumAge: 15000, timeout: 30000 });
  updateLoc();
}
function stopLoc(keepErr) {
  if (loc.id != null) navigator.geolocation.clearWatch(loc.id);
  loc.id = null; loc.fix = null;
  stopCompass();
  if (!keepErr) loc.err = '';
  updateLoc();
}
function onSite() {
  if (!loc.fix) return false;
  const { lim } = projection(), [x, y] = projection().P(loc.fix.lat, loc.fix.lon);
  return x > lim.x0 - 400 && x < lim.x1 + 400 && y > lim.y0 - 400 && y < lim.y1 + 400;
}
function centreOnMe() {
  const [x, y] = projection().P(loc.fix.lat, loc.fix.lon);
  mapState.view = clampView({ cx: x, cy: y, w: Math.min(mapState.view?.w || 400, 400) });
  applyView();
}
const fmtDist = m => m < 1000 ? `${Math.max(10, Math.round(m / 10) * 10)} m` : `${(m / 1000).toFixed(1)} km`;
function updateLoc() {
  const el = loc.el, svg = mapState.svg, me = svg?.querySelector('.me');
  hdg.key = relKey();
  svg?.closest('.mapbox')?.querySelector('.locbtn')?.classList.toggle('on', loc.id != null);
  const f = loc.fix, here = f && onSite();
  if (me) {
    me.toggleAttribute('hidden', !here);
    if (here) {
      const [x, y] = projection().P(f.lat, f.lon);
      const acc = me.querySelector('.acc');
      acc.setAttribute('cx', x); acc.setAttribute('cy', y); acc.setAttribute('r', Math.min(f.acc, 2000));
      const dot = me.querySelector('.medot');
      dot.dataset.x = x; dot.dataset.y = y; dot.classList.toggle('poor', f.acc > 100);
      const hg = dot.querySelector('.hdg');
      hg.toggleAttribute('hidden', hdg.deg == null);
      if (hdg.deg != null) hg.setAttribute('transform', `rotate(${hdg.deg.toFixed(1)})`);
      const v = mapState.sel && state.data.venues[mapState.sel], line = me.querySelector('.beeline');
      line.toggleAttribute('hidden', !v?.geo);
      if (v?.geo) { const [vx, vy] = projection().P(v.lat, v.lon); line.setAttribute('x1', x); line.setAttribute('y1', y); line.setAttribute('x2', vx); line.setAttribute('y2', vy); }
      applyView();
    }
  }
  const on = loc.id != null || loc.err;
  el.toggleAttribute('hidden', !on);
  if (!on) { el.replaceChildren(); return; }
  const lines = [];
  if (loc.err === 'denied') lines.push(h('p', { class: 'warn' }, T('locDenied')));
  else if (loc.err === 'unsupported') lines.push(h('p', { class: 'warn' }, T('locUnsupported')));
  else if (!f) lines.push(h('p', null, loc.err ? T('locUnavail') : T('locWaiting')));
  else if (!here) {
    const [x, y] = projection().P(f.lat, f.lon), { fit } = projection();
    const km = Math.hypot(x - (fit.x0 + fit.x1) / 2, y - (fit.y0 + fit.y1) / 2) / 1000;
    lines.push(h('p', null, T('locOff', { km: km < 10 ? km.toFixed(1) : Math.round(km) })));
  } else {
    const age = Math.round((Date.now() - f.at) / 60000);
    lines.push(h('p', { class: f.acc > 100 ? 'warn' : '' }, T(f.acc > 100 ? 'locPoor' : 'locAcc', { m: Math.round(f.acc) }),
      age >= 2 ? T('locStale', { n: age }) : '', loc.err ? ' · ' + T('locUnavail') : ''));
    const v = mapState.sel && state.data.venues[mapState.sel];
    if (v?.geo) {
      const [x, y] = projection().P(f.lat, f.lon), [vx, vy] = projection().P(v.lat, v.lon);
      const d = Math.hypot(vx - x, vy - y), deg = (Math.round(Math.atan2(vx - x, -(vy - y)) * 180 / Math.PI) + 360) % 360;
      const nm = shortName(v.name) || v.name;
      lines.push(h('p', { class: 'locto' }, d <= Math.max(25, f.acc) ? T('locNear', { v: nm })
        : T('locTo', { v: nm, d: fmtDist(d), dir: T('dirs').split(',')[Math.round(deg / 45) % 8], deg })));
      const r = relTo();
      if (r != null && d > Math.max(25, f.acc)) lines.push(h('p', { class: 'locrel' },
        T(hdg.src === 'gps' ? 'locRelG' : 'locRelC', { rel: T('rels').split(',')[r] })));
    } else lines.push(h('p', { class: 'muted' }, T('locPick')));
    lines.push(h('p', { class: 'muted small' }, T('locLine')));
  }
  el.replaceChildren(h('div', { class: 'loctext' }, lines),
    h('button', { type: 'button', class: 'linkbtn', onclick: () => stopLoc() }, loc.id != null ? T('locStop') : T('locClose')));
}

// ---------- clash comparison ----------
function renderCompare(aId, bId) {
  const { artists, sessions } = state.data;
  const A = artists[aId], B = artists[bId];
  const view = $('#detail-view');
  if (!A || !B) { go(''); return; }
  // The pair of sessions (one each) with the largest overlap.
  let best = null;
  for (const x of sessions) if (x.a === aId && x.kind !== 'hours') for (const y of sessions) if (y.a === bId && y.kind !== 'hours') {
    const min = Math.round((Math.min(x._e, y._e) - Math.max(x._s, y._s)) / MIN);
    if (min > 0 && (!best || min > best.min)) best = { x, y, min, maybe: x._u || y._u };
  }
  const col = (id, a, s) => h('div', { class: 'ccol' },
    h('div', { class: 'chead' }, avatar(id, 'av lg'), s && starBtn(s)),
    h('a', { class: 'cname', href: '#a/' + id }, a.name),
    s && h('div', { class: 'when' }, `${dayLabel(s.day, true)} ${hm(s.start)}–${s._u ? '?' : hm(s.end)}`),
    s?.v && h('button', { class: 'where', type: 'button', onclick: () => { mapState.sel = s.v; mapState.fly = true; go('#map/' + s.v); } }, '⌖ ', state.data.venues[s.v].name),
    bioView(a, id) || h('p', { class: 'muted small' }, T('noBio')));
  const lo = best && Math.max(best.x._s, best.y._s), hi = best && Math.min(best.x._e, best.y._e);
  view.replaceChildren(h('article', { class: 'detail cmp' },
    h('button', { class: 'back', type: 'button', onclick: () => history.length > 1 ? history.back() : go('') }, T('back')),
    h('h2', null, T('compareTitle')),
    best ? h('p', { class: 'overlap' }, best.maybe ? T('maybeClash') : T('overlapMin', { n: best.min }),
      h('span', { class: 'muted' }, ` · ${dayLabel(festDayOf(lo), true)} ${clock(lo)}–${clock(hi)}`))
      : h('p', { class: 'muted' }, T('noOverlap')),
    h('div', { class: 'cgrid' }, col(aId, A, best?.x), col(bId, B, best?.y))));
}
