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

const state = {
  lang: LS.get('lang', (navigator.language || '').toLowerCase().startsWith('zh') ? 'zh' : 'en'),
  day: null, venue: '', cat: 'all', q: '',
  hours: LS.get('hours', false), favsOnly: false,
  favs: new Set(LS.get('favs', [])),
  data: null, t: null, i18n: {}, listScroll: 0,
};

// ---------- helpers ----------
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) el.append(c.nodeType ? c : String(c));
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
  const upd = new Date(meta.fetchedAt).toLocaleString(state.lang === 'zh' ? 'zh-CN' : 'en-GB',
    { timeZone: 'Asia/Bangkok', dateStyle: 'medium', timeStyle: 'short' });
  $('#source').replaceChildren(T('source'), ': ', h('a', { href: meta.source, rel: 'noopener' }, 'wonderfruit.co'),
    ` · ${T('updatedAt')} ${upd} (UTC+7)`);

  $('#days').replaceChildren(...meta.festivalDays.map(d => {
    const [wd, md] = dayLabel(d);
    return h('button', { role: 'tab', type: 'button', 'data-day': d, 'aria-selected': String(d === state.day && !state.q),
      onclick: () => { state.day = d; renderList(); scrollTo(0, 0); } }, h('span', null, wd), h('b', null, md));
  }));

  const venues = Object.entries(state.data.venues)
    .filter(([id]) => state.venueCounts[id])
    .sort((a, b) => a[1].name.localeCompare(b[1].name));
  $('#venue').replaceChildren(h('option', { value: '' }, T('allVenues')),
    ...venues.map(([id, v]) => h('option', { value: id, selected: id === state.venue }, v.name)));

  $('#cats').replaceChildren(...CATS.map(c => h('button', { type: 'button', 'aria-pressed': String(c === state.cat),
    onclick: () => { state.cat = c; renderChrome(); renderList(); } }, T('cat.' + c))));
  renderDownloadStatus();
}

// ---------- list ----------
function filtered() {
  const { sessions, artists, venues } = state.data;
  const q = state.q.trim().toLowerCase();
  return sessions.filter(s => {
    const a = artists[s.a];
    if (!q && s.day !== state.day) return false;
    if (s.kind === 'hours' && !state.hours && !q) return false;
    if (state.venue && s.v !== state.venue) return false;
    if (state.cat !== 'all' && !a.cats.includes(state.cat)) return false;
    if (state.favsOnly && !state.favs.has(s.a)) return false;
    if (q && !(a.name.toLowerCase().includes(q) || (venues[s.v]?.name || '').toLowerCase().includes(q)
      || a.genres.some(g => g.toLowerCase().includes(q)))) return false;
    return true;
  });
}

function timeCell(s) {
  if (s.allDay) return h('div', { class: 't' }, T('allDay'));
  const nd = s.end && dateOf(s.end) !== dateOf(s.start) && hm(s.end) !== '00:00';
  return h('div', { class: 't' }, hm(s.start),
    s.end && h('small', null, '–' + hm(s.end), nd && h('span', { class: 'tag nd' }, T('nextDay'))));
}

function starBtn(id) {
  const on = state.favs.has(id);
  return h('button', { class: 'star', type: 'button', 'aria-pressed': String(on), 'aria-label': T(on ? 'unfavorite' : 'favorite'),
    onclick: e => { toggleFav(id); e.currentTarget.replaceWith(starBtn(id)); if (state.favsOnly) renderList(); } }, on ? '★' : '☆');
}
function toggleFav(id) {
  state.favs.has(id) ? state.favs.delete(id) : state.favs.add(id);
  LS.set('favs', [...state.favs]);
}

function row(s, n) {
  const a = state.data.artists[s.a], v = state.data.venues[s.v];
  const live = isNow(s, n);
  return h('li', { class: 'row' + (live ? ' now' : '') },
    timeCell(s),
    h('div', { class: 'main', onclick: () => go('#a/' + s.a) },
      h('div', { class: 'name' }, a.name,
        live && h('span', { class: 'tag now' }, T('now')),
        s.kind !== 'set' && h('span', { class: 'tag' }, T('kind.' + s.kind))),
      h('div', { class: 'meta' }, [v?.name, a.genres.slice(0, 2).join(' / ')].filter(Boolean).join(' · '))),
    starBtn(s.a));
}

function renderList() {
  const items = filtered();
  const n = nowBkk(), q = state.q.trim();
  const out = [];
  let lastKey = '';
  for (const s of items) {
    // Separators: per festival day when searching; "after midnight" inside a day.
    const after = dateOf(s.start) !== s.day;
    const key = (q ? s.day : '') + (after ? '+' : '');
    if (key !== lastKey) {
      const parts = [];
      if (q) parts.push(dayLabel(s.day, true));
      if (after) parts.push(T('afterMidnight', { date: dayLabel(dateOf(s.start), true) }));
      if (parts.length) out.push(h('li', { class: 'sep' }, parts.join(' · ')));
      lastKey = key;
    }
    out.push(row(s, n));
  }
  if (!items.length) out.push(h('li', { class: 'empty' }, T('noResults')));
  $('#list').replaceChildren(...out);
  $('#summary').textContent = T('count', { n: items.length });
  for (const b of $('#days').children) b.setAttribute('aria-selected', String(!q && b.dataset.day === state.day));
}

// ---------- detail ----------
function renderDetail(id) {
  const a = state.data.artists[id];
  const view = $('#detail-view');
  if (!a) { go(''); return; }
  const sess = state.data.sessions.filter(s => s.a === id);
  const imgSrc = a.img && /^https:\/\/a\.storyblok\.com\//.test(a.img) ? a.img + '/m/720x0' : a.img;
  const bio = a.bio.length
    ? a.bio.map(p => h('p', null, p.map(([text, href]) => href ? h('a', { href, rel: 'noopener', target: '_blank' }, text) : text)))
    : [h('p', { class: 'muted' }, T('noBio'))];
  const linkNames = { web: 'Web', instagram: 'Instagram', spotify: 'Spotify', soundcloud: 'SoundCloud', youtube: 'YouTube', facebook: 'Facebook', twitter: 'X' };
  view.replaceChildren(h('article', { class: 'detail' },
    h('button', { class: 'back', type: 'button', onclick: () => history.length > 1 ? history.back() : go('') }, T('back')),
    h('div', { style: 'display:flex;align-items:flex-start;gap:.5rem' }, h('h2', { style: 'flex:1' }, a.name), starBtn(id)),
    h('div', { class: 'muted small' }, [...a.cats.map(c => T('cat.' + c)), ...a.genres].join(' · ')),
    a.presenter && h('div', { class: 'small' }, `${T('presenter')}: ${a.presenter}`),
    a.free && h('div', { class: 'small' }, T('free')),
    imgSrc && h('img', { src: imgSrc, alt: '', hidden: true, onload: e => { e.currentTarget.hidden = false; }, onerror: e => e.currentTarget.remove() }),
    sess.length && h('h3', null, T('sessions')),
    sess.length && h('ul', null, sess.map(s => h('li', null,
      `${dayLabel(s.day, true)} · `,
      dateOf(s.start) !== s.day ? `${T('earlyOf', { date: dayLabel(dateOf(s.start), true) })} ` : '',
      s.allDay ? T('allDay') : `${hm(s.start)}${s.end ? '–' + hm(s.end) : ''}`,
      s.end && dateOf(s.end) !== dateOf(s.start) && hm(s.end) !== '00:00' ? ` (${T('nextDay')})` : '',
      state.data.venues[s.v] ? ` · ${state.data.venues[s.v].name}` : '',
      s.kind !== 'set' ? ` · ${T('kind.' + s.kind)}` : ''))),
    h('h3', null, T('bio'), T('bioNote') && h('span', { class: 'muted small' }, ` · ${T('bioNote')}`)),
    h('div', { class: 'bio' }, bio),
    h('div', { class: 'links' },
      h('a', { href: a.url, rel: 'noopener', target: '_blank' }, T('officialPage')),
      Object.entries(a.links || {}).map(([k, u]) => h('a', { href: u, rel: 'noopener', target: '_blank' }, linkNames[k] || k)))));
}

// ---------- routing ----------
function go(hash) { location.hash = hash; }
function route() {
  const m = /^#a\/(\d+)/.exec(location.hash);
  const list = $('#list-view'), detail = $('#detail-view');
  if (m) {
    if (!list.hidden) state.listScroll = scrollY;
    list.hidden = true; detail.hidden = false;
    renderDetail(m[1]); scrollTo(0, 0);
  } else {
    detail.hidden = true; list.hidden = false;
    scrollTo(0, state.listScroll);
  }
}

// ---------- offline download ----------
async function swCall(msg, wait) {
  let sw = navigator.serviceWorker?.controller;
  // First visit: page is not controlled yet; talk to the active worker directly.
  if (!sw && wait && navigator.serviceWorker) sw = (await navigator.serviceWorker.ready).active;
  return new Promise((resolve, reject) => {
    if (!sw) return reject(new Error('no service worker'));
    const ch = new MessageChannel();
    ch.port1.onmessage = e => resolve(e.data);
    sw.postMessage(msg, [ch.port2]);
    setTimeout(() => reject(new Error('timeout')), 60000);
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
    const r = await swCall({ type: 'download' }, true);
    if (!r.ok) throw new Error(r.error);
    try { await navigator.storage?.persist?.(); } catch {}
    $('#dl-top').hidden = true;
    // Refresh in-memory data in case it changed.
    state.data = prep(await getJSON('data/schedule.json'));
    renderChrome(); renderList();
    st.textContent = `${T('offlineReady')} · ${Math.round(r.bytes / 1024)} KB`;
  } catch (e) {
    console.warn(e); st.textContent = T('offlineFailed');
  } finally { btn.disabled = false; }
}

function prep(data) {
  state.venueCounts = {};
  for (const s of data.sessions) state.venueCounts[s.v] = (state.venueCounts[s.v] || 0) + 1;
  return data;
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
  try {
    const [data] = await Promise.all([getJSON('data/schedule.json'), loadLang(state.lang)]);
    state.data = prep(data);
  } catch (e) {
    console.error(e);
    try { await loadLang(state.lang); } catch {}
    $('#list').replaceChildren(h('li', { class: 'empty' }, state.t ? T('loadError') : 'Failed to load. Open once while online.'));
    return;
  }
  const days = state.data.meta.festivalDays;
  const n = nowBkk();
  const cur = (+n.slice(11, 13) < state.data.meta.dayBoundaryHour)
    ? new Date(Date.parse(n.slice(0, 10)) - 864e5).toISOString().slice(0, 10) : n.slice(0, 10);
  state.day = days.includes(cur) ? cur : days[0];

  $('#hours').checked = state.hours;
  $('#lang').onclick = async () => { await loadLang(state.lang === 'zh' ? 'en' : 'zh'); renderChrome(); renderList(); route(); };
  $('#venue').onchange = e => { state.venue = e.target.value; renderList(); };
  $('#q').oninput = e => { state.q = e.target.value; renderList(); };
  $('#hours').onchange = e => { state.hours = e.target.checked; LS.set('hours', state.hours); renderList(); };
  $('#favs').onchange = e => { state.favsOnly = e.target.checked; renderList(); };
  $('#dl').onclick = download;
  $('#dl-top').onclick = download;
  addEventListener('online', renderDownloadStatus);
  addEventListener('offline', renderDownloadStatus);
  addEventListener('hashchange', route);

  const m = /github\.io$/.test(location.hostname) && location.pathname.split('/')[1];
  if (m) $('#repo').href = `https://github.com/${location.hostname.split('.')[0]}/${m}`;

  renderChrome(); renderList(); route();
  setInterval(() => { if (!$('#list-view').hidden) renderList(); }, 60000); // refresh "now" marks
}
boot();
