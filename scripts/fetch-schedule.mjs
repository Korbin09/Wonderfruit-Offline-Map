#!/usr/bin/env node
// Fetch the Wonderfruit 2026 programme from the official website and save it
// as site/data/schedule.json. No dependencies; Node >= 20.
//
// Source: https://www.wonderfruit.co/directory — an Astro page whose
// <astro-island DirectoryList props="..."> attribute embeds every programme
// entry (Storyblok "artist" stories) with schedules and venues.
//
// Times in the source are naive Bangkok local strings ("2026-12-05 23:00").
// We keep them as local time with an explicit +07:00 offset.
//
// Safety: on any fetch/parse/validation failure, the previous schedule.json is
// left untouched and the script exits non-zero.
//
// Usage: node scripts/fetch-schedule.mjs [--from-file page.html]

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SOURCE_URL = 'https://www.wonderfruit.co/directory';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'site/data/schedule.json');
const TZ_OFFSET = '+07:00';
const DAY_BOUNDARY_HOUR = 6; // sessions starting before 06:00 belong to the previous festival day
const FESTIVAL_DAYS = ['2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07'];

// Our own coarse categories, derived from Storyblok category slugs.
const CATEGORY_MAP = [
  ['music', 'music'], ['intermission', 'music'], ['sound', 'music'],
  ['talks', 'talks'],
  ['wellness', 'wellness'],
  ['workshops-activities', 'workshops'],
  ['art', 'art'],
  ['food-drink', 'food'], ['culinary', 'food'], ['food-vendor', 'food'], ['bars', 'food'],
  ['family', 'family'],
];

function log(...a) { console.error('[fetch-schedule]', ...a); }

async function getHtml() {
  const i = process.argv.indexOf('--from-file');
  if (i > -1) return fs.readFileSync(process.argv[i + 1], 'utf8');
  const res = await fetch(SOURCE_URL, {
    headers: { 'user-agent': 'wonderfruit-offline-guide (open-source schedule mirror)' },
    signal: AbortSignal.timeout(120_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${SOURCE_URL}`);
  return await res.text();
}

const decodeEntities = s => s
  .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<')
  .replace(/&gt;/g, '>').replace(/&amp;/g, '&');

// Astro serialises island props as [type, value] tuples. 0 = plain value
// (objects/arrays recurse), 1 = array, 3 = Date. Other types are passed through.
function revive(v) {
  if (Array.isArray(v) && v.length === 2 && typeof v[0] === 'number') {
    const [t, x] = v;
    if (t === 1) return x.map(revive);
    if (t === 0) {
      if (Array.isArray(x)) return x.map(revive);
      if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([k, y]) => [k, revive(y)]));
      return x;
    }
    return x;
  }
  if (Array.isArray(v)) return v.map(revive);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, y]) => [k, revive(y)]));
  return v;
}

function extractProps(html) {
  const m = html.match(/<astro-island[^>]*component-url="[^"]*DirectoryList[^"]*"[^>]*props="([^"]*)"/);
  if (!m) throw new Error('DirectoryList island not found — page structure changed?');
  const props = revive(JSON.parse(decodeEntities(m[1])));
  if (!Array.isArray(props.artistsData)) throw new Error('artistsData missing from props');
  return props.artistsData;
}

// "2026-12-05 23:00" -> { date: "2026-12-05", min: minutes since that date's midnight }
function parseLocal(s) {
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})/.exec(s || '');
  if (!m) return null;
  return { date: m[1], min: +m[2] * 60 + +m[3] };
}
function addDays(date, n) {
  const d = new Date(date + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function toIso(date, min) {
  const dayShift = Math.floor(min / 1440);
  const m = ((min % 1440) + 1440) % 1440;
  const hh = String(Math.floor(m / 60)).padStart(2, '0');
  const mm = String(m % 60).padStart(2, '0');
  return `${addDays(date, dayShift)}T${hh}:${mm}:00${TZ_OFFSET}`;
}
const dayIndex = date => Math.round((Date.parse(date) - Date.parse('1970-01-01')) / 864e5);

function normaliseTimes(startStr, endStr) {
  const s = parseLocal(startStr);
  if (!s) return null;
  let e = parseLocal(endStr);
  // end as minutes relative to start's date
  let endMin = e ? s.min + (dayIndex(e.date) - dayIndex(s.date)) * 1440 + (e.min - s.min) : null;
  // Source quirk: "start 16:00, end same-date 00:00" means midnight that night.
  // Any end <= start on the same calendar date is treated as next day.
  if (endMin !== null && endMin <= s.min) endMin += 1440;
  // Source typos in the end date (e.g. Scent Post Office 12/5 16:00 → "2027-01-06 05:00",
  // 12/4 16:00 → "12/6 05:00"): nothing runs longer than 24 h, so keep the end time of
  // day and put it on the first occurrence after the start (→ 05:00 the next morning).
  if (endMin !== null && endMin - s.min > 1440) { endMin = e.min; if (endMin <= s.min) endMin += 1440; }
  const festivalDay = s.min < DAY_BOUNDARY_HOUR * 60 ? addDays(s.date, -1) : s.date;
  return {
    start: toIso(s.date, s.min),
    end: endMin === null ? null : toIso(s.date, endMin),
    day: festivalDay,
    overnight: endMin !== null && endMin > 1440, // crosses local midnight
  };
}

// ProseMirror/Tiptap doc -> array of paragraphs; each paragraph is an array of
// [text] or [text, href] runs. Keeps it tiny and safe to render without HTML.
function richToParas(doc) {
  const paras = [];
  for (const block of doc?.content || []) {
    if (block.type !== 'paragraph') continue;
    const runs = [];
    for (const n of block.content || []) {
      if (n.type === 'hard_break') runs.push(['\n']);
      else if (n.type === 'text' && n.text) {
        const link = (n.marks || []).find(m => m.type === 'link')?.attrs?.href;
        const last = runs[runs.length - 1];
        if (!link && last && last.length === 1) last[0] += n.text; // merge plain runs
        else runs.push(link ? [n.text, link] : [n.text]);
      }
    }
    if (runs.some(r => r[0].trim())) paras.push(runs);
  }
  return paras;
}

function categoriesOf(cats) {
  const out = new Set(), genres = new Set();
  for (const c of cats || []) {
    if (!c || typeof c !== 'object' || !c.full_slug) continue;
    const parts = c.full_slug.split('/');
    const topSlug = parts[1]?.replace(/-children$/, '');
    for (const [slug, cat] of CATEGORY_MAP) if (topSlug === slug) out.add(cat);
    if (c.full_slug.includes('genre-children') || c.full_slug.includes('type-children') || c.full_slug.includes('culinary-experiences-children')) genres.add(c.name.trim());
  }
  return { cats: [...out], genres: [...genres] };
}

function venueGroup(fullSlug) {
  if (!fullSlug) return '';
  if (fullSlug.includes('food-villages')) return 'Taste of Wonder';
  if (fullSlug.includes('wonderness-subs')) return 'Wonderness';
  if (fullSlug.includes('art-installations')) return 'Art';
  if (fullSlug.includes('utility-bars')) return 'Bars';
  return '';
}

// Venue map position from the official website's own map data (Storyblok
// venue block: center + polygon). Anything outside the festival area is ignored.
// scripts/venue-geo-manual.json can supply positions the website lacks:
// { "<venueId>": { "lat": 12.9, "lon": 101.0, "note": "..." } } — official data wins.
const AREA = { lat: [12.88, 12.92], lon: [100.98, 101.03] };
const inArea = (lat, lon) => lat >= AREA.lat[0] && lat <= AREA.lat[1] && lon >= AREA.lon[0] && lon <= AREA.lon[1];
const r6 = x => Math.round(x * 1e6) / 1e6;
function venueGeo(v) {
  const g = (v.content?.venue || [])[0];
  const lat = parseFloat(g?.center_latitude), lon = parseFloat(g?.center_longitude);
  if (!inArea(lat, lon)) return {};
  const poly = (g.polygon_points || []).map(p => [r6(parseFloat(p.latitude)), r6(parseFloat(p.longitude))]).filter(([a, b]) => inArea(a, b));
  return { lat: r6(lat), lon: r6(lon), ...(poly.length >= 3 ? { poly } : {}), geo: 'official' };
}
function applyManualGeo(venues) {
  let manual = {};
  try { manual = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/venue-geo-manual.json'), 'utf8')); } catch {}
  for (const [id, m] of Object.entries(manual)) {
    const v = venues[id];
    if (!v || v.geo || !inArea(+m.lat, +m.lon)) continue;
    Object.assign(v, { lat: r6(+m.lat), lon: r6(+m.lon), geo: 'manual' });
  }
}

function build(artistsData) {
  const artists = {}, venues = {}, sessions = [];
  for (const a of artistsData) {
    const c = a.content || {};
    const { cats, genres } = categoriesOf(c.category);
    const links = {};
    for (const k of ['web_link', 'instagram_link', 'spotify_link', 'soundcloud_link', 'youtube_link', 'facebook_link', 'twitter_link']) {
      const v = typeof c[k] === 'string' ? c[k].trim() : c[k]?.url?.trim?.();
      if (v && /^https?:\/\//.test(v)) links[k.replace('_link', '')] = v;
    }
    const img = c.featured_image?.filename || '';
    const id = String(a.id);
    artists[id] = {
      name: a.name.trim(),
      slug: a.slug,
      url: `https://www.wonderfruit.co/directory/${a.slug}`,
      cats, genres,
      presenter: [c.presenter_prefix, c.presenter].filter(x => typeof x === 'string' && x.trim()).join(' ').trim() || undefined,
      bio: richToParas(c.description),
      img: img || undefined,
      links: Object.keys(links).length ? links : undefined,
      free: c.free_to_join === true ? true : undefined,
    };
    for (const s of c.schedules || []) {
      const t = normaliseTimes(s.start, s.end);
      if (!t) continue;
      const v = (s.related_venue || [])[0] || (c.related_venue || [])[0];
      let vid = '';
      if (v && typeof v === 'object' && v.name) {
        vid = String(v.id);
        venues[vid] ||= { name: v.name.trim(), group: venueGroup(v.full_slug), ...venueGeo(v) };
      }
      sessions.push({
        a: id, v: vid, start: t.start, end: t.end, day: t.day,
        ...(t.overnight ? { overnight: true } : {}),
        ...(s.all_day ? { allDay: true } : {}),
        kind: s.type === 'operating_hours' ? 'hours' : s.type === 'bookable' ? 'bookable' : 'set',
        // Official session id: matches the ids in schedules shared from wonderfruit.co/schedule?id=…
        ...(s._uid ? { u: String(s._uid) } : {}),
      });
    }
  }
  sessions.sort((x, y) => x.start.localeCompare(y.start) || artists[x.a].name.localeCompare(artists[y.a].name));
  // Drop duplicate rows (same artist, venue, start, end); keep every official
  // session id on the surviving row (comma-separated) so shared schedules still match.
  const seen = new Map();
  const uniq = sessions.filter(s => {
    const k = [s.a, s.v, s.start, s.end].join('|'), first = seen.get(k);
    if (first) { if (s.u) first.u = first.u ? first.u + ',' + s.u : s.u; return false; }
    seen.set(k, s); return true;
  });
  applyManualGeo(venues);
  return { artists, venues, sessions: uniq };
}

function validate(data, prev) {
  const nA = Object.keys(data.artists).length, nS = data.sessions.length;
  if (nA < 20 || nS < 20) throw new Error(`too little data (artists=${nA}, sessions=${nS})`);
  if (prev) {
    const pA = Object.keys(prev.artists || {}).length, pS = (prev.sessions || []).length;
    if (nA < pA * 0.5 || nS < pS * 0.5) throw new Error(`data shrank by >50% (artists ${pA}->${nA}, sessions ${pS}->${nS}); refusing to overwrite`);
  }
  for (const s of data.sessions) {
    if (!data.artists[s.a]) throw new Error('session references unknown artist ' + s.a);
    if (s.end && s.end <= s.start) throw new Error('end <= start for ' + data.artists[s.a].name);
  }
}

async function main() {
  const prev = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : null;
  try {
    const html = await getHtml();
    const raw = extractProps(html);
    const data = build(raw);
    validate(data, prev);
    const sourceUpdatedAt = raw.map(a => a.updated_at || a.published_at).filter(Boolean).sort().pop() || null;
    const out = {
      meta: {
        source: SOURCE_URL,
        sourceName: 'Wonderfruit official website (wonderfruit.co/directory)',
        fetchedAt: new Date().toISOString(),
        sourceUpdatedAt,
        timezone: 'Asia/Bangkok',
        utcOffset: TZ_OFFSET,
        dayBoundaryHour: DAY_BOUNDARY_HOUR,
        festivalDays: FESTIVAL_DAYS,
        counts: { artists: Object.keys(data.artists).length, venues: Object.keys(data.venues).length, sessions: data.sessions.length },
      },
      ...data,
    };
    const unchanged = prev && JSON.stringify({ ...prev, meta: undefined }) === JSON.stringify({ ...out, meta: undefined });
    if (unchanged) {
      out.meta.sourceUpdatedAt = sourceUpdatedAt;
      log('programme unchanged; refreshing fetchedAt only');
    }
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    const tmp = OUT + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(out));
    fs.renameSync(tmp, OUT); // atomic replace
    log(`ok: ${out.meta.counts.artists} entries, ${out.meta.counts.sessions} sessions, ${out.meta.counts.venues} venues -> ${path.relative(ROOT, OUT)}`);
  } catch (err) {
    log('FAILED:', err.message);
    log(prev ? `kept previous data (fetchedAt ${prev.meta?.fetchedAt})` : 'no previous data to keep');
    process.exit(1);
  }
}

main();
