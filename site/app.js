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
// Proportional timeline (single stage): pixels per minute, minimum card height,
// gaps longer than GAP_MIN minutes are collapsed to GAP_PX.
const PX = 1.5, MIN_H = 64, GAP_MIN = 60, GAP_PX = 44, MAX_LANES = 4;

const state = {
  lang: LS.get('lang', (navigator.language || '').toLowerCase().startsWith('zh') ? 'zh' : 'en'),
  day: null, venue: '', cat: 'all', q: '',
  hours: LS.get('hours', false), favsOnly: false,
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
  document.title = T('title');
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
function filtered() {
  const { sessions, artists, venues } = state.data;
  const q = state.q.trim().toLowerCase();
  return sessions.filter(s => {
    const a = artists[s.a];
    if (!q && s.day !== state.day) return false;
    if (s.kind === 'hours' && !state.hours && !q) return false;
    if (state.venue && !q && s.v !== state.venue) return false;
    if (state.cat !== 'all' && !a.cats.includes(state.cat)) return false;
    if (state.favsOnly && !state.favs.has(s.a)) return false;
    if (q && !(a.name.toLowerCase().includes(q) || (venues[s.v]?.name || '').toLowerCase().includes(q)
      || a.genres.some(g => g.toLowerCase().includes(q)))) return false;
    return true;
  });
}

function starBtn(id) {
  const on = state.favs.has(id);
  return h('button', { class: 'star', type: 'button', 'aria-pressed': String(on), 'aria-label': T(on ? 'unfavorite' : 'favorite'),
    onclick: e => {
      e.stopPropagation(); toggleFav(id); e.currentTarget.replaceWith(starBtn(id));
      // Clash tags / next stops depend on the favourites.
      if (!$('#list-view').hidden) renderList();
      else if (!$('#map-view').hidden) renderMap();
      else if (/^#a\//.test(location.hash)) renderDetail(id);
    } }, on ? '★' : '☆');
}
function toggleFav(id) {
  state.favs.has(id) ? state.favs.delete(id) : state.favs.add(id);
  LS.set('favs', [...state.favs]);
  mapState.clashes = null;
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
      h('div', { class: 'when' }, timeText(s), crossesDay(s) && h('span', { class: 'tag nd' }, T('nextDay')),
        live && h('span', { class: 'tag now' }, T('now')),
        s.kind !== 'set' && h('span', { class: 'tag' }, T('kind.' + s.kind)), clashTag(s)),
      !opts.noVenue && v && venueBtn(s.v)),
    starBtn(s.a));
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

// Proportional timeline for one stage: height follows duration; overlapping
// events are packed into lanes placed alternately right / left of the axis.
function proportional(items, n) {
  const day = state.day;
  const allDay = items.filter(s => s.allDay || !s.end);
  const ev = items.filter(s => !s.allDay && s.end).map(s => {
    const st = minOf(s.start, day), en = minOf(s.end, day);
    return { s, st, en, ve: Math.max(en, st + MIN_H / PX) };
  }).sort((a, b) => a.st - b.st || b.ve - a.ve);
  // Overlap clusters + greedy lane assignment.
  const clusters = [];
  for (const e of ev) {
    let c = clusters[clusters.length - 1];
    if (!c || e.st >= c.end) clusters.push(c = { start: e.st, end: e.ve, ev: [], lanes: [] });
    c.end = Math.max(c.end, e.ve);
    let lane = c.lanes.findIndex(end => end <= e.st);
    if (lane < 0) { lane = c.lanes.length; c.lanes.push(0); }
    c.lanes[lane] = e.ve; e.lane = lane; c.ev.push(e);
  }
  if (clusters.some(c => c.lanes.length > MAX_LANES)) return null; // too dense; caller falls back

  const nodes = [];
  let y = 8, prevEnd = null, zig = 0;
  const nMin = minOf(n + ':00+07:00', day);
  let nowY = null;
  for (const c of clusters) {
    if (prevEnd !== null) {
      const gap = c.start - prevEnd;
      if (gap > GAP_MIN) {
        nodes.push(h('div', { class: 'gap', style: { top: y + 'px', height: GAP_PX + 'px' } }, h('span', null, T('gap'))));
        y += GAP_PX;
      } else y += gap * PX;
    }
    const top = y, Y = m => top + (m - c.start) * PX;
    // Hour ticks on the axis (and the midnight marker).
    for (let m = Math.ceil(c.start / 60) * 60; m < c.end; m += 60) {
      const hh = String((m / 60) % 24).padStart(2, '0');
      nodes.push(h('div', { class: 'tick' + (m === 1440 ? ' midnight' : ''), style: { top: Y(m) + 'px' } },
        h('span', null, m === 1440 ? T('midnight') : `${hh}:00`)));
    }
    if (nMin >= c.start && nMin <= c.end) nowY = Y(nMin);
    const K = c.lanes.length;
    for (const e of c.ev) {
      let side, k, cnt;
      if (K === 1) { side = zig++ % 2 ? 'l' : 'r'; k = 0; cnt = 1; }
      else { side = e.lane % 2 ? 'l' : 'r'; k = Math.floor(e.lane / 2); cnt = side === 'r' ? Math.ceil(K / 2) : Math.floor(K / 2); }
      const t = Y(e.st), hgt = (e.ve - e.st) * PX - 6;
      nodes.push(h('div', { class: 'dot', style: { top: t + 'px' } }));
      nodes.push(card(e.s, n, side, { noVenue: true, compact: cnt > 1,
        style: { top: t + 'px', height: hgt + 'px', '--k': k, '--K': cnt } }));
    }
    y += (c.end - c.start) * PX;
    prevEnd = c.end;
  }
  if (nowY !== null) nodes.push(h('div', { class: 'nowline', style: { top: nowY + 'px' } }, h('span', null, T('now'))));
  const wrap = [];
  if (allDay.length) wrap.push(agenda(allDay, n, false));
  wrap.push(h('div', { class: 'tl prop', style: { height: (y + 16) + 'px' } }, nodes));
  return h('div', null, wrap);
}

function renderList() {
  const items = filtered();
  const n = nowBkk(), q = state.q.trim();
  let view = null;
  if (!items.length) view = h('p', { class: 'empty' }, T('noResults'));
  else if (!q && state.venue) view = proportional(items, n);
  view ||= agenda(items, n, !!q);
  $('#timeline').replaceChildren(view);
  $('#summary').replaceChildren(T('count', { n: items.length }),
    ...(state.venue && !q ? [` · ${state.data.venues[state.venue]?.name || ''} · `, h('a', { href: '#map/' + state.venue, id: 'summary-map',
      onclick: () => { mapState.sel = state.venue; mapState.fly = true; } }, T('viewOnMap'))] : []));
  for (const b of $('#days').children) b.setAttribute('aria-selected', String(!q && b.dataset.day === state.day));
  $('#venues').hidden = !!q;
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
        h('div', { class: 'muted small' }, [...a.cats.map(c => T('cat.' + c)), ...a.genres].join(' · '))),
      starBtn(id)),
    a.presenter && h('div', { class: 'small' }, `${T('presenter')}: ${a.presenter}`),
    a.free && h('div', { class: 'small' }, T('free')),
    sess.length && h('h3', null, T('sessions')),
    sess.length && h('ul', { class: 'sess' }, sess.map(s => h('li', { class: isNow(s, n) ? 'now' : '' },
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
  $('#hours').onchange = e => { state.hours = e.target.checked; LS.set('hours', state.hours); renderVenues(); renderList(); };
  $('#favs').onchange = e => { state.favsOnly = e.target.checked; renderList(); };
  $('#dl').onclick = download;
  $('#dl-top').onclick = download;
  $('#install').onclick = install;
  addEventListener('online', renderDownloadStatus);
  addEventListener('offline', renderDownloadStatus);
  addEventListener('hashchange', route);

  renderChrome(); renderList(); route();
  setInterval(() => { // refresh "now" marks
    if (!$('#list-view').hidden) renderList();
    else if (!$('#map-view').hidden && mapState.mode !== 'pick') renderMap();
  }, 60000);
}
// Run after every deferred script (map.js) has loaded.
document.addEventListener('DOMContentLoaded', boot);
