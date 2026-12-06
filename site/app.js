'use strict';
// Wonderfruit 2026 offline guide — no framework, no build.
// All times in data are Bangkok local ISO strings with +07:00. We display the
// local part of the string directly, so the phone's own time zone never matters.

const $ = s => document.querySelector(s);
const LS = {
  get: (k, d) => { try { const v = localStorage.getItem('wf.' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem('wf.' + k, JSON.stringify(v)); } catch {} },
};
const CATS = ['all', 'music', 'wellness', 'workshops', 'talks', 'art', 'food', 'family'];
// Single-stage list: a free gap longer than GAP_MIN minutes gets a "· · ·" marker.
const GAP_MIN = 60;

const state = {
  lang: LS.get('lang', (navigator.language || '').toLowerCase().startsWith('zh') ? 'zh' : 'en'),
  day: null, venue: '', cat: 'all', q: '',
  hours: LS.get('hours', false), favsOnly: false, mode: LS.get('mode', 'list'),
  favs: new Set(LS.get('favs', [])),
  data: null, zh: {}, t: null, i18n: {}, listScroll: 0, installEvt: null,
};

// ---------- helpers ----------
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') for (const [p, x] of Object.entries(v)) el.style.setProperty(p, x);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat(Infinity)) if (c != null && c !== false) el.append(c.nodeType ? c : String(c));
  return el;
}
const T = (k, vars) => {
  let s = state.t?.[k] ?? k;
  if (vars) for (const [a, b] of Object.entries(vars)) s = s.replace('{' + a + '}', b);
  return s;
};
const hm = iso => iso.slice(11, 16);
const dateOf = iso => iso.slice(0, 10);
function dayLabel(date, long) {
  const d = new Date(date + 'T00:00:00Z');
  const wd = state.t.weekday[d.getUTCDay()];
  const md = `${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
  return long ? `${md} ${wd}` : [wd, md];
}
// Current Bangkok wall-clock as "YYYY-MM-DDTHH:MM"
const nowBkk = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 16);
const isNow = (s, n) => s.start.slice(0, 16) <= n && n < (s.end || s.start).slice(0, 16);
// Minutes since 00:00 of the festival day (may exceed 1440 after midnight).
const minOf = (iso, day) => (Date.parse(iso) - Date.parse(day + 'T00:00:00+07:00')) / 6e4;
const crossesDay = s => s.end && dateOf(s.end) !== dateOf(s.start) && hm(s.end) !== '00:00';
const timeText = s => s.allDay ? T('allDay') : hm(s.start) + (s.end ? '–' + hm(s.end) : '');

async function getJSON(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(url + ' ' + r.status);
  return r.json();
}
async function loadLang(lang) {
  state.i18n[lang] ||= await getJSON(`i18n/${lang}.json`);
  state.lang = lang; state.t = state.i18n[lang];
  LS.set('lang', lang);
  document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
}

// Small round avatar: our own 96px thumbnail, falling back to initials.
function avatar(id, cls = 'av') {
  const a = state.data.artists[id];
  const initials = a.name.replace(/[^\p{L}\p{N} ]/gu, '').split(/\s+/).filter(Boolean).slice(0, 2).map(w => [...w][0]).join('').toUpperCase() || '·';
  const el = h('span', { class: cls, 'aria-hidden': 'true' }, h('span', { class: 'ini' }, initials));
  if (state.avatars[id]) {
    const img = h('img', { src: `avatars/${id}.webp`, alt: '', loading: 'lazy', decoding: 'async',
      onload: () => el.classList.add('loaded'), onerror: () => img.remove() });
    el.append(img);
  }
  return el;
}

// ---------- static chrome ----------
function renderChrome() {
  const { meta } = state.data;
  document.title = T('docTitle');
  $('#about').replaceChildren(h('h2', null, T('aboutTitle')), ...T('about').map(t => h('p', null, t)),
    ...T('faq').map(([q, a]) => h('details', null, h('summary', null, q), h('p', null, a))));
  $('#title').textContent = T('title');
  $('#lang').textContent = T('langSwitch');
  $('#lang').setAttribute('aria-label', T('langSwitchLabel'));
  $('#q').placeholder = T('searchPlaceholder');
  $('#hours-label').textContent = T('includeHours');
  $('#favs-label').textContent = T('favoritesOnly');
  $('#time-note').textContent = T('timeNote');
  $('#disclaimer').textContent = T('disclaimer');
  $('#tab-list').textContent = T('tabSchedule');
  $('#tab-map').textContent = T('tabMap');
  const upd = new Date(meta.fetchedAt).toLocaleString(state.lang === 'zh' ? 'zh-CN' : 'en-GB',
    { timeZone: 'Asia/Bangkok', dateStyle: 'medium', timeStyle: 'short' });
  $('#source').replaceChildren(T('source'), ': ', h('a', { href: meta.source, rel: 'noopener' }, 'wonderfruit.co'),
    ` · ${T('updatedAt')} ${upd} (UTC+7)`);

  $('#days').replaceChildren(...meta.festivalDays.map(d => {
    const [wd, md] = dayLabel(d);
    return h('button', { role: 'tab', type: 'button', 'data-day': d, 'aria-selected': String(d === state.day && !state.q),
      onclick: () => { state.day = d; if (state.q) clearSearch(); renderVenues(); renderList(); scrollTo(0, 0); } }, h('span', null, wd), h('b', null, md));
  }));
  $('#cats').replaceChildren(...CATS.map(c => h('button', { type: 'button', 'aria-pressed': String(c === state.cat),
    onclick: () => { state.cat = c; renderChrome(); renderList(); } }, T('cat.' + c))));
  renderVenues();
  renderInstall();
  renderDownloadStatus();
  renderImport();
}

// Stage chips: only places with something on the selected day, busiest first.
function renderVenues() {
  const counts = {};
  for (const s of state.data.sessions) if (s.day === state.day && s.v && (state.hours || s.kind !== 'hours')) counts[s.v] = (counts[s.v] || 0) + 1;
  if (state.venue && !counts[state.venue]) counts[state.venue] = 0;
  const ids = Object.keys(counts).sort((a, b) => counts[b] - counts[a] || state.data.venues[a].name.localeCompare(state.data.venues[b].name));
  const chip = (id, label) => h('button', { type: 'button', 'aria-pressed': String(state.venue === id),
    onclick: e => { state.venue = id; renderVenues(); renderList(); scrollTo(0, 0); } }, label);
  $('#venues').replaceChildren(chip('', T('allVenues')), ...ids.map(id => chip(id, state.data.venues[id].name)));
  $('#venues [aria-pressed="true"]')?.scrollIntoView({ block: 'nearest', inline: 'center' });
}

// ---------- timeline ----------
function filtered(allVenues) {
  const { sessions, artists, venues } = state.data;
  const q = state.q.trim().toLowerCase();
  return sessions.filter(s => {
    const a = artists[s.a];
    if (!q && s.day !== state.day) return false;
    if (s.kind === 'hours' && !state.hours && !q) return false;
    if (state.venue && !q && !allVenues && s.v !== state.venue) return false;
    if (state.cat !== 'all' && !a.cats.includes(state.cat)) return false;
    if (state.favsOnly && !isFav(s)) return false;
    if (q && !(a.name.toLowerCase().includes(q) || (venues[s.v]?.name || '').toLowerCase().includes(q)
      || a.genres.some(g => g.toLowerCase().includes(q)))) return false;
    return true;
  });
}

// Favourites are per session (artist + start time), so starring one of several
// sessions of the same act does not star the others.
const favKey = s => s.a + '@' + s.start;
const isFav = s => state.favs.has(favKey(s));
function starBtn(s) {
  const on = isFav(s);
  return h('button', { class: 'star', type: 'button', 'aria-pressed': String(on), 'aria-label': T(on ? 'unfavorite' : 'favorite'),
    onclick: e => {
      e.stopPropagation(); toggleFav(s); e.currentTarget.replaceWith(starBtn(s));
      // Clash tags / next stops depend on the favourites.
      if (!$('#list-view').hidden) renderList();
      else if (!$('#map-view').hidden) renderMap();
      else if (/^#a\//.test(location.hash)) renderDetail(s.a);
      else if (/^#cmp\//.test(location.hash)) route();
    } }, on ? '★' : '☆');
}
function toggleFav(s) {
  const k = favKey(s);
  state.favs.has(k) ? state.favs.delete(k) : state.favs.add(k);
  LS.set('favs', [...state.favs]);
  mapState.clashes = null;
}
// Old favourites were artist ids (one star = every session). Convert them once
// to that artist's sessions (shows only when it has any, as "next stops" did).
function migrateFavs() {
  const old = [...state.favs].filter(k => !k.includes('@'));
  if (!old.length) return;
  const { sessions } = state.data;
  for (const id of old) {
    state.favs.delete(id);
    const mine = sessions.filter(s => s.a === id);
    const shows = mine.filter(s => s.kind !== 'hours');
    for (const s of shows.length ? shows : mine) state.favs.add(favKey(s));
  }
  LS.set('favs', [...state.favs]);
}
// ---------- import a schedule shared from wonderfruit.co ----------
// "Share my schedule" on wonderfruit.co gives wonderfruit.co/schedule?id=<uuid>.
// The official site reads that list from this public API (CORS *): it returns
// { firstname, schedules: [official session ids] }. Our sessions keep those ids
// in `u` (comma-separated when duplicates were merged), so we can match them.
const SHARE_API = 'https://4aduywkbm1.execute-api.ap-southeast-1.amazonaws.com/prod/schedule?uid=ap-southeast-1:';
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const imp = { status: '', res: null, sync: LS.get('officialSync', null), note: '' };
function shareId(text) {
  const t = String(text || '').trim();
  const m = t.match(new RegExp('[?&]id=(' + UUID.source + ')', 'i')) || t.match(UUID);
  return m ? (m[1] || m[0]).toLowerCase() : '';
}
function sessionsByUid() {
  const m = new Map();
  for (const s of state.data.sessions) for (const u of (s.u || '').split(',')) if (u) m.set(u, s);
  return m;
}
async function fetchShare(id) {
  const r = await fetch(SHARE_API + id, { cache: 'no-store' });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const j = await r.json();
  const ids = [...new Set((j.schedules || []).map(String))];
  const by = sessionsByUid();
  const found = ids.map(u => by.get(u)).filter(Boolean);
  return { id, name: (j.firstname || '').trim(), ids, missing: ids.length - found.length,
    sessions: [...new Set(found)].sort((a, b) => a.start.localeCompare(b.start)) };
}
async function runImport(text) {
  const id = shareId(text);
  if (!id) { imp.status = 'bad'; return renderImport(); }
  if (navigator.onLine === false) { imp.status = 'offline'; return renderImport(); }
  imp.status = 'loading'; imp.res = null; renderImport();
  try { imp.res = await fetchShare(id); imp.status = 'ok'; }
  catch (e) { console.warn(e); imp.status = 'fail'; }
  renderImport();
}
function favsChanged() {
  LS.set('favs', [...state.favs]); mapState.clashes = null;
  if (!$('#list-view').hidden) renderList();
}
// Star every matched session and remember the share, so later visits keep the
// favourites in step with the official list (adds new picks, drops removed ones).
function starAllAndSync(res) {
  const keys = {};
  for (const s of res.sessions) state.favs.add(favKey(s));
  const by = sessionsByUid();
  for (const u of res.ids) { const s = by.get(u); if (s) keys[u] = favKey(s); }
  imp.sync = { id: res.id, name: res.name, keys, at: new Date().toISOString() };
  LS.set('officialSync', imp.sync);
  imp.note = T('importAdded', { n: res.sessions.length });
  favsChanged(); renderImport();
}
// Re-read the linked share. `keys` maps official id -> the favourite key we set,
// so a session the user un-starred by hand is left alone, removed picks are
// un-starred, new picks starred, and a pick whose time moved follows it.
async function syncOfficial(manual) {
  const cur = imp.sync;
  if (!cur) return;
  if (navigator.onLine === false) { if (manual) { imp.note = T('importOffline'); renderImport(); } return; }
  try {
    const res = await fetchShare(cur.id);
    const by = sessionsByUid(), keys = {}, now = new Set(res.ids);
    let add = 0, del = 0;
    for (const u of res.ids) {
      const s = by.get(u);
      if (!s) { if (cur.keys[u]) keys[u] = cur.keys[u]; continue; }
      const k = favKey(s), prev = cur.keys[u];
      if (!prev) { if (!state.favs.has(k)) { state.favs.add(k); add++; } }
      else if (prev !== k && state.favs.has(prev)) { state.favs.delete(prev); state.favs.add(k); }
      keys[u] = k;
    }
    for (const [u, k] of Object.entries(cur.keys)) if (!now.has(u) && state.favs.has(k)) { state.favs.delete(k); del++; }
    imp.sync = { ...cur, name: res.name || cur.name, keys, at: new Date().toISOString() };
    LS.set('officialSync', imp.sync);
    favsChanged();
    imp.note = manual || add || del ? T('importSyncChanged', { add, del }) : '';
  } catch (e) { console.warn(e); if (manual) imp.note = T('importFail'); }
  renderImport();
}
function renderImport() {
  const box = $('#import');
  if (!box || !state.t) return;
  const input = h('textarea', { id: 'import-text', rows: '2', placeholder: T('importPlaceholder'), 'aria-label': T('importTitle') });
  input.value = imp.text || '';
  input.oninput = e => { imp.text = e.target.value; };
  const kids = [h('h2', null, T('importTitle')), h('p', { class: 'small muted' }, T('importHint')),
    h('form', { class: 'import-form', onsubmit: e => { e.preventDefault(); runImport(input.value); } },
      input, h('button', { type: 'submit', class: 'dl', disabled: imp.status === 'loading' }, T(imp.status === 'loading' ? 'importLoading' : 'importBtn')))];
  if (['bad', 'offline', 'fail'].includes(imp.status)) kids.push(h('p', { class: 'small err' }, T('import' + imp.status[0].toUpperCase() + imp.status.slice(1))));
  const r = imp.status === 'ok' && imp.res;
  if (r) {
    const who = r.name ? T('importResult', { name: r.name, n: r.sessions.length }) : T('importResultAnon', { n: r.sessions.length });
    let lastDay = '';
    const rows = [];
    for (const s of r.sessions) {
      if (s.day !== lastDay) { rows.push(h('li', { class: 'iday' }, dayLabel(s.day, true))); lastDay = s.day; }
      const a = state.data.artists[s.a], v = state.data.venues[s.v];
      rows.push(h('li', null, h('span', { class: 'it' }, timeText(s)),
        h('a', { href: '#a/' + s.a }, a.name), v && h('span', { class: 'muted' }, ' · ' + v.name), starBtn(s)));
    }
    const synced = imp.sync?.id === r.id;
    kids.push(h('div', { class: 'import-res' }, h('h3', null, who),
      r.missing ? h('p', { class: 'small muted' }, T('importMissing', { n: r.missing })) : null,
      h('ul', null, rows),
      r.sessions.length && h('button', { type: 'button', class: 'dl alt', onclick: () => starAllAndSync(r) }, T(synced ? 'importStarAgain' : 'importAddAll'))));
  }
  if (imp.sync) {
    const at = new Date(imp.sync.at).toLocaleString(state.lang === 'zh' ? 'zh-CN' : 'en-GB', { timeZone: 'Asia/Bangkok', dateStyle: 'medium', timeStyle: 'short' });
    kids.push(h('p', { class: 'small import-sync' },
      T(imp.sync.name ? 'importSynced' : 'importSyncedAnon', { name: imp.sync.name, time: at }), ' ',
      h('button', { type: 'button', class: 'linkbtn', onclick: () => syncOfficial(true) }, T('importSyncNow')), ' · ',
      h('button', { type: 'button', class: 'linkbtn', onclick: () => { imp.sync = null; LS.set('officialSync', null); imp.note = ''; renderImport(); } }, T('importUnlink'))));
  }
  if (imp.note) kids.push(h('p', { class: 'small muted' }, imp.note));
  const focused = document.activeElement?.id === 'import-text';
  box.replaceChildren(...kids.filter(Boolean));
  if (focused) $('#import-text').focus();
}

// Stage name as a button that opens the map centred on that stage.
const venueBtn = (vid, cls = 'where') => h('button', { class: cls, type: 'button', 'data-v': vid,
  onclick: e => { e.stopPropagation(); mapState.sel = vid; mapState.fly = true; go('#map/' + vid); } }, state.data.venues[vid].name);
function clashTag(s) {
  const c = clashesOf(s)[0];
  if (!c) return null;
  const all = clashesOf(s).map(x => state.data.artists[x.s.a].name).join(', ');
  return h('button', { class: 'tag clash', type: 'button', title: all,
    onclick: e => { e.stopPropagation(); go(`#cmp/${s.a}/${c.s.a}`); } }, clashLabel(c));
}

// One event card. side: 'l' | 'r' (which side of the axis it sits on).
function card(s, n, side, opts = {}) {
  const a = state.data.artists[s.a], v = state.data.venues[s.v];
  const live = isNow(s, n);
  return h('div', { class: `card ${side}${live ? ' now' : ''}${opts.compact ? ' compact' : ''}`, style: opts.style,
    role: 'link', tabindex: '0', 'data-a': s.a,
    onclick: () => go('#a/' + s.a), onkeydown: e => { if (e.key === 'Enter') go('#a/' + s.a); } },
    avatar(s.a),
    h('div', { class: 'body' },
      h('div', { class: 'name' }, a.name),
      h('div', { class: 'when' }, !opts.noTime && timeText(s), !opts.noTime && crossesDay(s) && h('span', { class: 'tag nd' }, T('nextDay')),
        live && h('span', { class: 'tag now' }, T('now')),
        s.kind !== 'set' && h('span', { class: 'tag' }, T('kind.' + s.kind)), clashTag(s)),
      !opts.noVenue && v && venueBtn(s.v)),
    starBtn(s));
}

const sep = (text, cls = '') => h('div', { class: 'sep ' + cls }, h('span', null, text));

// Agenda timeline: central axis, one node per start time; events that start
// together sit left and right of the axis. Used for "all stages" and search.
function agenda(items, n, byDay) {
  const out = [];
  let lastKey = '', zig = 0;
  for (let i = 0; i < items.length;) {
    const s0 = items[i];
    const after = dateOf(s0.start) !== s0.day;
    const key = (byDay ? s0.day : '') + (after ? '+' : '');
    if (key !== lastKey) {
      if (byDay && !lastKey.startsWith(s0.day)) out.push(sep(dayLabel(s0.day, true), 'day'));
      if (after) out.push(sep(T('afterMidnight', { date: dayLabel(dateOf(s0.start), true) }), 'mid'));
      lastKey = key;
    }
    let j = i;
    while (j < items.length && items[j].start === s0.start && items[j].day === s0.day) j++;
    const group = items.slice(i, j);
    const live = group.some(s => isNow(s, n));
    const cards = group.length === 1
      ? [card(group[0], n, zig++ % 2 ? 'l' : 'r')]
      : group.map((s, k) => card(s, n, k % 2 ? 'r' : 'l'));
    out.push(h('div', { class: 'slot' + (live ? ' live' : '') },
      h('div', { class: 'node' }, h('span', null, s0.allDay ? T('allDay') : hm(s0.start))),
      h('div', { class: 'cards' + (group.length === 1 ? ' one' : '') }, cards)));
    i = j;
  }
  return h('div', { class: 'tl agenda' }, out);
}

// Single stage: compact list, one full-width row per event with the times in a
// left column. Events whose times overlap are grouped under an "N overlapping"
// bracket instead of being squeezed side by side (which clipped them on phones).
function stageList(items, n) {
  const day = state.day;
  const allDay = items.filter(s => s.allDay || !s.end);
  const ev = items.filter(s => !s.allDay && s.end).map(s => ({ s, st: minOf(s.start, day), en: minOf(s.end, day) }))
    .sort((a, b) => a.st - b.st || b.en - a.en);
  const clusters = [];
  for (const e of ev) {
    const c = clusters[clusters.length - 1];
    if (c && e.st < c.end) { c.ev.push(e); c.end = Math.max(c.end, e.en); }
    else clusters.push({ start: e.st, end: e.en, ev: [e] });
  }
  const nMin = minOf(n + ':00+07:00', day);
  const anyLive = ev.some(e => isNow(e.s, n));
  const row = e => h('div', { class: 'lrow' + (isNow(e.s, n) ? ' live' : '') },
    h('div', { class: 'ltime' }, h('b', null, hm(e.s.start)), h('span', null, hm(e.s.end)),
      crossesDay(e.s) && h('span', { class: 'tag nd' }, T('nextDay'))),
    card(e.s, n, 'r', { noVenue: true, noTime: true }));
  const out = [];
  let prevEnd = null, mid = false, nowShown = anyLive || !ev.length || nMin < ev[0].st || nMin >= Math.max(...ev.map(e => e.en));
  for (const c of clusters) {
    if (!mid && dateOf(c.ev[0].s.start) !== day) {
      mid = true;
      out.push(sep(T('afterMidnight', { date: dayLabel(dateOf(c.ev[0].s.start), true) }), 'mid'));
    } else if (prevEnd !== null && c.start - prevEnd > GAP_MIN) out.push(h('div', { class: 'sgap' }, T('gap')));
    if (!nowShown && nMin < c.start) { nowShown = true; out.push(h('div', { class: 'snow' }, h('span', null, T('nowAt', { t: hm(n) })))); }
    out.push(c.ev.length === 1 ? row(c.ev[0])
      : h('div', { class: 'ovl' }, h('div', { class: 'ovl-h' }, T('overlapN', { n: c.ev.length })), c.ev.map(row)));
    prevEnd = c.end;
  }
  const wrap = [];
  if (allDay.length) wrap.push(agenda(allDay, n, false));
  if (out.length) wrap.push(h('div', { class: 'slist' }, out));
  return h('div', null, wrap);
}

// Stage × time grid for the whole day: one column per stage (wider when a stage
// has overlapping events), time runs down. The box scrolls both ways with the
// stage names and the hours pinned. Opening hours / all-day entries are drawn as
// faint bands behind a stage's events.
const GR = { PX: 1.6, MINH: 40, LW: 100 };
function gridView(items, n) {
  const day = state.day, { venues, artists } = state.data;
  const isBg = s => s.allDay || s.kind === 'hours';
  const ev = items.map(s => {
    const st = minOf(s.start, day), en = s.end ? minOf(s.end, day) : st + 30;
    return { s, st, en, ve: Math.max(en, st + GR.MINH / GR.PX), bg: isBg(s) };
  });
  const fg = ev.filter(e => !e.bg).sort((a, b) => a.st - b.st || b.en - a.en);
  const span = (fg.length ? fg : ev).filter(e => !e.s.allDay);
  const t0 = Math.floor(Math.min(...span.map(e => e.st)) / 60) * 60;
  // The grid ends at 05:00 next morning (no endless tail from long opening hours or bad
  // source dates); only if a set starts between 05:00 and the 06:00 day boundary
  // (sunrise sets) does it run to 06:00 so that set is still visible.
  const cap = fg.some(e => e.st >= 29 * 60) ? 30 * 60 : 29 * 60;
  const t1 = Math.min(cap, Math.ceil(Math.max(...span.map(e => e.ve)) / 60) * 60);
  const y = m => (Math.min(Math.max(m, t0), t1) - t0) * GR.PX;
  // Columns: stages ordered by number of events; lanes per stage.
  const cols = new Map();
  for (const e of ev) if (!cols.has(e.s.v)) cols.set(e.s.v, { v: e.s.v, lanes: [], fg: [], bg: [] });
  // Lanes per overlap group, so events that overlap nothing use the full column width.
  for (const e of fg) {
    const c = cols.get(e.s.v);
    if (!c.grp || e.st >= c.grp.end) c.grp = { end: 0, lanes: [] };
    const g = c.grp;
    let l = g.lanes.findIndex(end => end <= e.st);
    if (l < 0) { l = g.lanes.length; g.lanes.push(0); }
    g.lanes[l] = e.ve; g.end = Math.max(g.end, e.ve); e.lane = l; e.g = g; c.fg.push(e);
    if (g.lanes.length > c.lanes.length) c.lanes = g.lanes;
  }
  for (const e of ev) if (e.bg) cols.get(e.s.v).bg.push(e);
  // Music stages first (most music events), then the rest by number of events.
  const music = c => c.fg.filter(e => artists[e.s.a].cats.includes('music')).length;
  const list = [...cols.values()].filter(c => venues[c.v]).map(c => (c.m = music(c), c))
    .sort((a, b) => b.m - a.m || b.fg.length - a.fg.length || venues[a.v].name.localeCompare(venues[b.v].name));
  const H = (t1 - t0) * GR.PX;
  const nMin = minOf(n + ':00+07:00', day), showNow = nMin >= t0 && nMin <= t1;
  const head = [h('div', { class: 'gcorner' })], body = [], times = [];
  let x = 0;
  for (const c of list) {
    const w = Math.max(1, c.lanes.length) * GR.LW;
    head.push(h('button', { class: 'gv', type: 'button', style: { width: w + 'px' }, title: venues[c.v].name,
      onclick: () => { state.venue = c.v; setMode('list'); } }, h('span', null, venues[c.v].name)));
    const kids = c.bg.map(e => h('div', { class: 'gbg', style: { top: y(e.st) + 'px', height: Math.max(y(e.en) - y(e.st), 18) + 'px' },
      role: 'link', onclick: () => go('#a/' + e.s.a) }, h('span', null, artists[e.s.a].name)));
    for (const e of c.fg) {
      const top = y(e.st), hgt = y(e.ve) - top - 2;
      const lines = Math.max(1, Math.floor((hgt - 6 - 13) / 13));
      kids.push(h('div', { class: 'gev' + (isNow(e.s, n) ? ' now' : '') + (isFav(e.s) ? ' fav' : ''),
        style: { top: top + 'px', height: hgt + 'px', left: `calc(${e.lane} * 100% / ${e.g.lanes.length} + 2px)`, width: `calc(100% / ${e.g.lanes.length} - 4px)` },
        role: 'link', tabindex: '0', 'data-a': e.s.a, title: `${artists[e.s.a].name} · ${timeText(e.s)}`,
        onclick: () => go('#a/' + e.s.a), onkeydown: k => { if (k.key === 'Enter') go('#a/' + e.s.a); } },
        starBtn(e.s), h('span', { class: 't' }, timeText(e.s)),
        h('span', { class: 'nm', style: { '-webkit-line-clamp': String(lines) } }, artists[e.s.a].name)));
    }
    body.push(h('div', { class: 'gcol', style: { left: x + 'px', width: w + 'px' } }, kids));
    x += w;
  }
  for (let m = t0; m <= t1; m += 60) {
    const hh = String((m / 60) % 24).padStart(2, '0');
    times.push(h('span', { class: m === 1440 ? 'mid' : '', style: { top: y(m) + 'px' } }, `${hh}:00`));
  }
  if (t0 < 1440 && t1 > 1440) body.push(h('div', { class: 'gline mid', style: { top: y(1440) + 'px' } }));
  if (showNow) {
    body.push(h('div', { class: 'gline now', style: { top: y(nMin) + 'px' } }));
    times.push(h('span', { class: 'now', style: { top: y(nMin) + 'px' } }, hm(n)));
  }
  return h('div', { class: 'gwrap', 'data-day': day, 'data-now': showNow ? y(nMin) : '' },
    h('div', { class: 'ghead', style: { width: `calc(var(--gtw) + ${x}px)` } }, head),
    h('div', { class: 'gbody', style: { height: H + 24 + 'px', width: `calc(var(--gtw) + ${x}px)` } },
      h('div', { class: 'gtimes' }, times),
      h('div', { class: 'gcols', style: { width: x + 'px', '--hr': 60 * GR.PX + 'px' } }, body)));
}
function setMode(m) {
  state.mode = m; LS.set('mode', m);
  renderList(); scrollTo(0, 0);
}
// Fit the grid box between the sticky header and the floating tab bar.
// The grid box fits in the first screen (from where it starts down to the tab
// bar), so the whole box — including its last hour — is visible without first
// scrolling the page; everything inside scrolls in the box.
function sizeGrid() {
  const g = $('#timeline .gwrap');
  if (!g) return;
  const docTop = g.getBoundingClientRect().top + scrollY, tabs = $('#tabs').getBoundingClientRect();
  g.style.height = Math.max(340, Math.min(tabs.top, innerHeight) - docTop - 10) + 'px';
}

// The filter bar (search, categories, toggles) sticks right under the sticky header.
// --hdr follows the header's height (it changes with fonts, language and the slim
// map/detail header); .stuck adds the bar look only once it is actually pinned.
function stickyFilters() {
  const top = $('.top'), bar = $('.filters'), root = document.documentElement;
  const setH = () => root.style.setProperty('--hdr', top.getBoundingClientRect().height + 'px');
  if (window.ResizeObserver) new ResizeObserver(setH).observe(top);
  setH();
  let raf = 0;
  const check = () => { raf = 0; bar.classList.toggle('stuck', !$('#list-view').hidden && bar.getBoundingClientRect().top <= top.getBoundingClientRect().bottom + .5 && scrollY > 0); };
  addEventListener('scroll', () => { if (!raf) raf = requestAnimationFrame(check); }, { passive: true });
  addEventListener('resize', check);
}

function renderList() {
  const q = state.q.trim(), grid = state.mode === 'grid' && !q;
  const items = filtered(grid);
  const n = nowBkk();
  const old = $('#timeline .gwrap');
  const keep = old && old.dataset.day === state.day ? [old.scrollLeft, old.scrollTop] : null;
  let view = null;
  if (!items.length) view = h('p', { class: 'empty' }, T('noResults'));
  else if (grid) view = gridView(items, n);
  else if (!q && state.venue) view = stageList(items, n);
  view ||= agenda(items, n, !!q);
  $('#timeline').replaceChildren(view);
  $('#mode').hidden = !!q;
  $('#mode').replaceChildren(...[['list', T('modeList')], ['grid', T('modeGrid')]].map(([m, label]) =>
    h('button', { type: 'button', 'aria-pressed': String(state.mode === m), onclick: () => state.mode !== m && setMode(m) }, label)));
  $('#summary').replaceChildren(T('count', { n: items.length }),
    ...(grid ? [' · ', T('gridStages', { n: new Set(items.map(s => s.v)).size })]
      : state.venue && !q ? [` · ${state.data.venues[state.venue]?.name || ''} · `, h('a', { href: '#map/' + state.venue, id: 'summary-map',
      onclick: () => { mapState.sel = state.venue; mapState.fly = true; } }, T('viewOnMap'))] : []));
  for (const b of $('#days').children) b.setAttribute('aria-selected', String(!q && b.dataset.day === state.day));
  $('#venues').hidden = !!q || grid;
  // Size the grid box after the header/summary above it have their final height.
  requestAnimationFrame(sizeGrid);
  const g = $('#timeline .gwrap');
  if (g) {
    sizeGrid();
    if (keep) [g.scrollLeft, g.scrollTop] = keep;
    else if (g.dataset.now) g.scrollTop = Math.max(0, +g.dataset.now - 80);
  }
}

function clearSearch() { state.q = ''; $('#q').value = ''; }

// ---------- detail ----------
function bioBlock(lang, a, id) {
  if (lang === 'zh') {
    const zh = state.zh[id]?.p;
    if (!zh) return null;
    return h('section', { class: 'bio zh', lang: 'zh-CN' },
      h('h3', null, T('bioZh'), h('span', { class: 'muted small' }, ` · ${T('bioZhNote')}`)),
      zh.map(p => h('p', null, p)));
  }
  if (!a.bio.length) return null;
  return h('section', { class: 'bio en', lang: 'en' },
    h('h3', null, T('bioEn')),
    a.bio.map(p => h('p', null, p.map(([text, href]) => href ? h('a', { href, rel: 'noopener', target: '_blank' }, text) : text))));
}

// Bio in the UI language only. English UI never shows the Chinese translation;
// Chinese UI shows the translation, with the English original folded away
// (or the English text alone when no translation exists).
function bioView(a, id) {
  const en = bioBlock('en', a, id);
  if (state.lang !== 'zh') return en;
  const zh = bioBlock('zh', a, id);
  if (!zh) return en;
  return en ? [zh, h('details', { class: 'orig' }, h('summary', null, T('showOriginal')), en)] : zh;
}

function renderDetail(id) {
  const a = state.data.artists[id];
  const view = $('#detail-view');
  if (!a) { go(''); return; }
  const sess = state.data.sessions.filter(s => s.a === id);
  const imgSrc = a.img && /^https:\/\/a\.storyblok\.com\//.test(a.img) ? a.img + '/m/720x0' : a.img;
  const bios = bioView(a, id);
  const linkNames = { web: 'Web', instagram: 'Instagram', spotify: 'Spotify', soundcloud: 'SoundCloud', youtube: 'YouTube', facebook: 'Facebook', twitter: 'X' };
  const n = nowBkk();
  view.replaceChildren(h('article', { class: 'detail' },
    h('button', { class: 'back', type: 'button', onclick: () => history.length > 1 ? history.back() : go('') }, T('back')),
    imgSrc && h('img', { class: 'hero', src: imgSrc, alt: '', hidden: true, onload: e => { e.currentTarget.hidden = false; }, onerror: e => e.currentTarget.remove() }),
    h('div', { class: 'head' }, avatar(id, 'av lg'),
      h('div', { class: 'grow' }, h('h2', null, a.name),
        h('div', { class: 'muted small' }, [...a.cats.map(c => T('cat.' + c)), ...a.genres].join(' · ')))),
    a.presenter && h('div', { class: 'small' }, `${T('presenter')}: ${a.presenter}`),
    a.free && h('div', { class: 'small' }, T('free')),
    sess.length && h('h3', null, T('sessions')),
    sess.length && h('ul', { class: 'sess' }, sess.map(s => h('li', { class: isNow(s, n) ? 'now' : '' }, starBtn(s),
      h('b', null, dayLabel(s.day, true)),
      h('span', null, dateOf(s.start) !== s.day ? `${T('earlyOf', { date: dayLabel(dateOf(s.start), true) })} ` : '',
        timeText(s), crossesDay(s) ? ` (${T('nextDay')})` : ''),
      s.v && venueBtn(s.v, 'where inline'),
      s.kind !== 'set' && h('span', { class: 'muted' }, T('kind.' + s.kind)),
      clashesOf(s).map(c => h('span', { class: 'clash' },
        c.maybe ? T('maybeClashWith', { name: state.data.artists[c.s.a].name }) : T('clashWith', { name: state.data.artists[c.s.a].name, n: c.min }),
        ' ', h('a', { href: `#cmp/${id}/${c.s.a}` }, T('compare'))))))),
    bios || h('p', { class: 'muted' }, T('noBio')),
    h('div', { class: 'links' },
      h('a', { href: a.url, rel: 'noopener', target: '_blank' }, T('officialPage')),
      Object.entries(a.links || {}).map(([k, u]) => h('a', { href: u, rel: 'noopener', target: '_blank' }, linkNames[k] || k)))));
}

// ---------- routing ----------
function go(hash) { location.hash = hash; }
// Routes: '' list · #a/<artist> · #map[/<venue>] · #cmp/<artist>/<artist>
function route() {
  const hash = location.hash;
  const list = $('#list-view'), detail = $('#detail-view'), mapv = $('#map-view');
  const wasMap = !mapv.hidden;
  if (!list.hidden) state.listScroll = scrollY;
  let m, page;
  if ((m = /^#a\/(\d+)/.exec(hash))) { page = 'detail'; renderDetail(m[1]); }
  else if ((m = /^#cmp\/(\d+)\/(\d+)/.exec(hash))) { page = 'detail'; renderCompare(m[1], m[2]); }
  else if ((m = /^#map(?:\/(\d+))?/.exec(hash))) {
    page = 'map';
    const vid = m[1] && state.data.venues[m[1]] ? m[1] : '';
    if (vid && !wasMap) mapState.fly = true; // arriving from schedule/detail: centre on it
    mapState.sel = vid;
  } else page = 'list';
  list.hidden = page !== 'list'; detail.hidden = page !== 'detail'; mapv.hidden = page !== 'map';
  $('.top').classList.toggle('slim', page !== 'list');
  for (const a of $('#tabs').children) a.setAttribute('aria-current', String(a.dataset.tab === (page === 'map' ? 'map' : 'list')));
  if (page === 'map') { renderMap(); if (!wasMap) scrollTo(0, 0); }
  else if (page === 'detail') scrollTo(0, 0);
  else scrollTo(0, state.listScroll);
}

// ---------- add to home screen ----------
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
function renderInstall() {
  const btn = $('#install');
  const done = isStandalone();
  btn.textContent = done ? T('installed') : T('install');
  btn.disabled = done;
}
async function install() {
  if (state.installEvt) {
    state.installEvt.prompt();
    try { await state.installEvt.userChoice; } catch {}
    state.installEvt = null; renderInstall();
    return;
  }
  const steps = isIOS() ? T('installIos') : T('installOther');
  const dlg = $('#install-sheet');
  dlg.replaceChildren(h('form', { method: 'dialog' },
    h('h3', null, T('installTitle')),
    h('ol', null, steps.map(s => h('li', null, s))),
    h('p', { class: 'small muted' }, T('installAfter')),
    h('button', { class: 'dl', value: 'ok' }, T('close'))));
  dlg.showModal ? dlg.showModal() : dlg.setAttribute('open', '');
}

// ---------- offline download ----------
async function swCall(msg, wait, ms = 60000) {
  let sw = navigator.serviceWorker?.controller;
  // First visit: page is not controlled yet; talk to the active worker directly.
  if (!sw && wait && navigator.serviceWorker) sw = (await navigator.serviceWorker.ready).active;
  return new Promise((resolve, reject) => {
    if (!sw) return reject(new Error('no service worker'));
    const ch = new MessageChannel();
    ch.port1.onmessage = e => resolve(e.data);
    sw.postMessage(msg, [ch.port2]);
    setTimeout(() => reject(new Error('timeout')), ms);
  });
}
async function renderDownloadStatus() {
  const btn = $('#dl'), st = $('#dl-status');
  const top = $('#dl-top');
  btn.textContent = T('download');
  top.textContent = '⬇ ' + T('downloadPrompt');
  let complete = false;
  try { complete = (await swCall({ type: 'status' })).complete; } catch {}
  st.textContent = complete ? T('offlineReady') : '';
  top.hidden = complete || !('serviceWorker' in navigator);
  if (!navigator.onLine) st.textContent = [st.textContent, T('offlineNow')].filter(Boolean).join(' · ');
}
async function download() {
  const btn = $('#dl'), st = $('#dl-status');
  btn.disabled = true; st.textContent = T('downloading');
  try {
    const r = await swCall({ type: 'download' }, true, 300000);
    if (!r.ok) throw new Error(r.error);
    try { await navigator.storage?.persist?.(); } catch {}
    $('#dl-top').hidden = true;
    await loadData(); // refresh in-memory data in case it changed
    renderChrome(); renderList();
    st.textContent = `${T('offlineReady')} · ${(r.bytes / 1048576).toFixed(1)} MB`;
  } catch (e) {
    console.warn(e); st.textContent = T('offlineFailed');
  } finally { btn.disabled = false; }
}

async function loadData() {
  const [data, zh, av] = await Promise.all([
    getJSON('data/schedule.json'),
    getJSON('data/bios-zh.json').catch(() => ({ bios: {} })),
    getJSON('avatars/index.json').catch(() => ({})),
  ]);
  state.data = data; state.zh = zh.bios || {}; state.avatars = av;
  mapState.proj = null; mapState.svg = null;
  prepTimes();
  migrateFavs();
}

// ---------- boot ----------
async function boot() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(e => console.warn('SW', e));
    navigator.serviceWorker.addEventListener('message', e => {
      if (e.data?.type === 'data-updated') {
        const b = $('#banner'); b.textContent = T('updateAvailable'); b.hidden = false;
        b.onclick = () => location.reload();
      }
    });
    navigator.serviceWorker.addEventListener('controllerchange', renderDownloadStatus);
  }
  addEventListener('beforeinstallprompt', e => { e.preventDefault(); state.installEvt = e; });
  addEventListener('appinstalled', () => { state.installEvt = null; if (state.t) renderInstall(); });
  try {
    await Promise.all([loadData(), loadLang(state.lang)]);
  } catch (e) {
    console.error(e);
    try { await loadLang(state.lang); } catch {}
    $('#timeline').replaceChildren(h('p', { class: 'empty' }, state.t ? T('loadError') : 'Failed to load. Open once while online.'));
    return;
  }
  const days = state.data.meta.festivalDays;
  const n = nowBkk();
  const cur = (+n.slice(11, 13) < state.data.meta.dayBoundaryHour)
    ? new Date(Date.parse(n.slice(0, 10)) - 864e5).toISOString().slice(0, 10) : n.slice(0, 10);
  state.day = days.includes(cur) ? cur : days[0];

  $('#hours').checked = state.hours;
  $('#lang').onclick = async () => { await loadLang(state.lang === 'zh' ? 'en' : 'zh'); mapState.svg = null; renderChrome(); renderList(); route(); };
  $('#q').oninput = e => { state.q = e.target.value; renderList(); };
  addEventListener('resize', sizeGrid);
  stickyFilters();
  document.fonts?.ready.then(sizeGrid); // web font changes the height of everything above the grid
  $('#hours').onchange = e => { state.hours = e.target.checked; LS.set('hours', state.hours); renderVenues(); renderList(); };
  $('#favs').onchange = e => { state.favsOnly = e.target.checked; renderList(); };
  $('#dl').onclick = download;
  $('#dl-top').onclick = download;
  $('#install').onclick = install;
  addEventListener('online', renderDownloadStatus);
  addEventListener('offline', renderDownloadStatus);
  addEventListener('hashchange', route);

  renderChrome(); renderList(); route();
  // wondermap.live/?id=<uuid> (same query as the official share link) opens the import with it.
  const qid = shareId(location.search);
  if (qid) { imp.text = 'https://wonderfruit.co/schedule?id=' + qid; runImport(imp.text); }
  syncOfficial(false);
  setInterval(() => { // refresh "now" marks
    if (!$('#list-view').hidden) renderList();
    else if (!$('#map-view').hidden && mapState.mode !== 'pick') renderMap();
  }, 60000);
}
// Run after every deferred script (map.js) has loaded.
document.addEventListener('DOMContentLoaded', boot);
