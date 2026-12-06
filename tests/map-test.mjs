#!/usr/bin/env node
// Map / time / favourites acceptance test (real browser, faked Bangkok clock).
// Covers: schedule -> map jump, map -> stage panel -> schedule jump, "now / +30"
// across midnight, gaps, unannounced end times, favourite clashes with overlap
// minutes, numbered next stops and the side-by-side bio comparison.
//
//   PW_DIR=/tmp/pw node tests/map-test.mjs
// (Playwright is not a project dependency; see tests/offline-test.mjs.)
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(process.env.PW_DIR ? path.resolve(process.env.PW_DIR) + '/' : import.meta.url);
const { chromium } = require('playwright');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 8767;
const URL_ = `http://127.0.0.1:${PORT}/`;
const OUT = process.env.SHOT_DIR || path.join(os.tmpdir(), 'wf-map-test');
fs.mkdirSync(OUT, { recursive: true });

const data = JSON.parse(fs.readFileSync(path.join(ROOT, 'site/data/schedule.json'), 'utf8'));
const A = data.artists, V = data.venues;
const ms = iso => Date.parse(iso);
const MIN = 6e4;
const durZh = m => m < 60 ? `${m} 分钟` : m % 60 ? `${Math.floor(m / 60)} 小时 ${m % 60} 分钟` : `${m / 60} 小时`;
const iso = t => new Date(t + 7 * 36e5).toISOString().slice(0, 16).replace('T', ' ');
const shows = data.sessions.filter(s => s.kind !== 'hours' && s.v && V[s.v].geo && s.end);
const atVenue = (v, t) => shows.filter(s => s.v === v && ms(s.start) <= t && t < ms(s.end));

const results = [];
const check = (name, ok, extra = '') => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + extra : ''}`); };

// ---- choose fixtures from the real data ----
// Cross-midnight: a venue with exactly one set at 23:50 that ends before 00:20
// and a different set running at 00:20 (night of day D).
let X = null;
for (const d of data.meta.festivalDays) {
  const t1 = ms(`${d}T23:50:00+07:00`), t2 = t1 + 30 * MIN;
  for (const v of Object.keys(V)) {
    const a = atVenue(v, t1), b = atVenue(v, t2);
    if (a.length === 1 && b.length === 1 && a[0] !== b[0] && a[0].kind === 'set' && b[0].kind === 'set') { X = { d, v, t1, t2, s1: a[0], s2: b[0] }; break; }
  }
  if (X) break;
}
// Gap: a venue idle at t but with another set later the same festival day.
let G = null;
for (const s of shows) {
  const t = ms(s.end) + 5 * MIN;
  const nxt = shows.filter(x => x.v === s.v && ms(x.start) > t && x.day === s.day).sort((a, b) => ms(a.start) - ms(b.start))[0];
  if (nxt && !atVenue(s.v, t).length && !data.sessions.some(x => x.v === s.v && ms(x.start) <= t && t < ms(x.end || x.start))
    && ms(nxt.start) - t >= 20 * MIN && ms(nxt.start) - t < 120 * MIN) { G = { v: s.v, t, nxt, gap: Math.round((ms(nxt.start) - t) / MIN) }; break; }
}
// Clash: two music sets of different artists at different venues that overlap.
let C = null;
for (const a of shows) {
  if (a.kind !== 'set') continue;
  for (const b of shows) {
    if (b === a || b.a === a.a || b.v === a.v || b.kind !== 'set') continue;
    const ov = Math.round((Math.min(ms(a.end), ms(b.end)) - Math.max(ms(a.start), ms(b.start))) / MIN);
    if (ov >= 15 && ov < 90 && ms(b.start) > ms(a.start) && A[a.a].bio.length && A[b.a].bio.length
      && data.sessions.filter(s => s.a === a.a).length === 1 && data.sessions.filter(s => s.a === b.a).length === 1) { C = { a, b, ov }; break; }
  }
  if (C) break;
}
console.log('fixtures:');
console.log(`  midnight: ${V[X.v].name}: ${A[X.s1.a].name} ${X.s1.start}–${X.s1.end} → ${A[X.s2.a].name} ${X.s2.start}`);
console.log(`  gap:      ${V[G.v].name} at ${iso(G.t)}, next ${A[G.nxt.a].name} in ${G.gap} min`);
console.log(`  clash:    ${A[C.a.a].name} (${V[C.a.v].name}) × ${A[C.b.a].name} (${V[C.b.v].name}) = ${C.ov} min`);

const server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1', '--directory', path.join(ROOT, 'site')], { stdio: 'ignore' });
await new Promise(r => setTimeout(r, 800));
const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? 'chrome', headless: true });
// opts.geo: simulated position ({latitude, longitude, accuracy}) with permission granted;
// opts.geoInit: script replacing navigator.geolocation (signal errors); opts.hd: allow the
// local-preview raster (data/hd/) — by default it is blocked so the test matches production.
const newPage = async (time, favs = [], mutate, opts = {}) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'zh-CN', serviceWorkers: 'block',
    ...(opts.geo ? { geolocation: opts.geo, permissions: ['geolocation'] } : {}) });
  if (!opts.hd) await ctx.route('**/data/hd/**', r => r.fulfill({ status: 404, body: 'not found' }));
  if (opts.geoInit) await ctx.addInitScript(opts.geoInit, opts.geoArg);
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', e => page.errors.push(String(e)));
  await page.clock.install({ time: new Date(time) });
  await ctx.addInitScript(f => { localStorage.setItem('wf.favs', JSON.stringify(f)); localStorage.setItem('wf.lang', '"zh"'); }, favs);
  if (mutate) await page.route('**/data/schedule.json', async r => { const j = await (await r.fetch()).json(); mutate(j); await r.fulfill({ json: j }); });
  await page.goto(URL_);
  await page.waitForSelector('#timeline .card');
  return page;
};
const panelText = async page => (await page.textContent('#vpanel')).replace(/\s+/g, ' ');
// Is the selected marker inside the visible map box?
const markerVisible = (page, v) => page.evaluate(v => {
  const m = document.querySelector(`.mk[data-v="${v}"] .dot`).getBoundingClientRect(), b = document.querySelector('.mapbox').getBoundingClientRect();
  return m.left >= b.left && m.right <= b.right && m.top >= b.top && m.bottom <= b.bottom;
}, v);

// ---- 1. schedule -> map -> schedule, cross-midnight ----
let page = await newPage(X.t1);
await page.click(`#days button[data-day="${X.d}"]`);
const card = page.locator('#timeline .card').filter({ has: page.locator('.name', { hasText: A[X.s1.a].name }) }).first();
await card.locator('button.where').click();
await page.waitForSelector('#vpanel');
check('schedule → map: tapping stage name opens map at that stage', (await page.evaluate(() => location.hash)) === '#map/' + X.v
  && (await page.textContent('#vpanel h2')) === V[X.v].name && await page.locator(`.mk.sel[data-v="${X.v}"]`).count() === 1, V[X.v].name);
check('schedule → map: stage centred and highlighted', await markerVisible(page, X.v) && await page.locator(`.vp.sel[data-v="${X.v}"]`).count() <= 1);
let pt = await panelText(page);
const left1 = Math.round((ms(X.s1.end) - X.t1) / MIN);
check('map 23:50 (now): panel shows current artist + remaining', pt.includes(A[X.s1.a].name) && pt.includes(`还剩 ${durZh(left1)}`) && pt.includes(A[X.s2.a].name), `${A[X.s1.a].name}, 还剩 ${left1} 分钟, next ${A[X.s2.a].name}`);
check('map 23:50: bio of current artist available', !A[X.s1.a].bio.length || (await page.textContent('#vpanel .vbio summary')).includes(A[X.s1.a].name));
await page.screenshot({ path: path.join(OUT, 'a-2350.png') });
await page.click('.seg button[data-mode="+30"]');
await page.waitForFunction(() => document.querySelector('.tline').textContent.includes('00:20'));
pt = await panelText(page);
const left2 = Math.round((ms(X.s2.end) - X.t2) / MIN);
const tl = await page.textContent('.tline');
check('map +30 → 00:20: switches to the after-midnight set, same festival day', pt.includes(A[X.s2.a].name) && pt.includes('还剩') && !pt.includes(`还剩 ${durZh(left1)}`)
  && tl.includes(`${+X.d.slice(5, 7)}/${+X.d.slice(8)}`) && tl.includes('午夜后'), `${tl.trim()} · ${A[X.s2.a].name}, 还剩 ${left2}`);
await page.screenshot({ path: path.join(OUT, 'b-0020.png') });
// pick mode 00:20 on day D == +30
await page.click('.seg button[data-mode="pick"]');
await page.selectOption('#pick-day', X.d);
await page.fill('#pick-time', '00:20'); await page.dispatchEvent('#pick-time', 'change');
await page.waitForFunction(() => document.querySelector('.tline').textContent.includes('00:20'));
check('map pick "day D, 00:20" = early hours after day D', (await panelText(page)).includes(A[X.s2.a].name));
// map -> schedule
await page.click('#vpanel .linkbtn');
await page.waitForSelector('.slist .card, .tl.agenda .card');
const chip = await page.textContent('#venues [aria-pressed="true"]');
check('map → schedule: "在日程中查看此舞台" opens that stage\'s timeline', chip === V[X.v].name && await page.locator('#timeline .card', { hasText: A[X.s2.a].name }).count() > 0, chip);
check('schedule: stage summary links back to map', await page.locator('#summary-map').count() === 1);
// tap a marker on the map directly
await page.click('#tab-map');
await page.waitForSelector('svg.map');
const tapTarget = await page.evaluate(() => {
  for (const m of document.querySelectorAll('.mk.live')) {
    const r = m.querySelector('.dot').getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
    // keep clear of the bottom tab bar (Chrome's touch adjustment would snap to it)
    if (y < document.querySelector('#tabs').getBoundingClientRect().top - 120 && document.elementFromPoint(x, y)?.closest('.mk') === m) return { v: m.dataset.v, x, y };
  }
});
if (tapTarget) {
  await page.touchscreen.tap(tapTarget.x, tapTarget.y);
  await page.waitForFunction(v => document.querySelector('#vpanel')?.dataset.v === v, tapTarget.v);
  check('map: tapping a stage marker shows its panel', (await page.textContent('#vpanel h2')) === V[tapTarget.v].name && (await panelText(page)).includes('还剩'), V[tapTarget.v].name);
} else check('map: tapping a stage marker shows its panel', false, 'no tappable live marker');
check('no page errors (1)', !page.errors.length, page.errors.join('; '));
await page.context().close();

// ---- 2. gap ----
page = await newPage(G.t);
await page.goto(URL_ + '#map/' + G.v);
await page.waitForSelector('#vpanel');
pt = await panelText(page);
check('gap between sets: "空档 · 下一场 N 分钟后"', pt.includes('空档') && pt.includes(A[G.nxt.a].name) && pt.includes(`下一场 ${durZh(G.gap)}后`), pt.slice(0, 120));
await page.context().close();

// ---- 3. unannounced end time (injected: drop the end of the 23:50 set) ----
page = await newPage(X.t1, [], j => { const s = j.sessions.find(s => s.a === X.s1.a && s.start === X.s1.start && s.v === X.v); s.end = null; });
await page.goto(URL_ + '#map/' + X.v);
await page.waitForSelector('#vpanel');
pt = await panelText(page);
check('unknown end: shows "结束时间未公布", set runs until next set', pt.includes('结束时间未公布') && pt.includes(A[X.s1.a].name));
await page.click('.seg button[data-mode="+30"]');
await page.waitForFunction(() => document.querySelector('.tline').textContent.includes('00:20'));
check('unknown end: +30 shows the following set', (await panelText(page)).includes(A[X.s2.a].name) && !(await page.textContent('#vpanel')).includes('结束时间未公布'));
await page.context().close();

// ---- 4. favourites: clash minutes, next stops, compare ----
const tBefore = ms(C.a.start) - 60 * MIN;
page = await newPage(tBefore, [C.a.a, C.b.a]);
await page.click(`#days button[data-day="${C.a.day}"]`);
const tagA = page.locator('#timeline .card').filter({ has: page.locator('.name', { hasText: A[C.a.a].name }) }).first().locator('.tag.clash');
check('schedule: clashing favourite shows real overlap minutes', (await tagA.textContent()) === `撞场 ${C.ov}′`, await tagA.textContent());
await page.click('#tab-map');
await page.check('#mine');
await page.waitForSelector('.onnow.mine');
const mine = (await page.textContent('.onnow.mine')).replace(/\s+/g, ' ');
const stops = await page.$$eval('.mk.stop', m => m.map(x => x.dataset.v + ':' + x.querySelector('.num').textContent));
check('next stops: favourites listed with clash minutes', mine.includes(A[C.a.a].name) && mine.includes(A[C.b.a].name) && mine.includes(`重叠 ${C.ov} 分钟`));
check('next stops: numbered markers on both stages', stops.includes(`${C.a.v}:1`) && stops.includes(`${C.b.v}:2`), stops.join(' '));
await page.screenshot({ path: path.join(OUT, 'c-mine.png'), fullPage: true });
// during the first set (after it started, before the second) the first is still catchable
await page.click('.onnow.mine .clash button');
await page.waitForSelector('.cgrid');
const cols = await page.$$eval('.ccol', cs => cs.map(c => c.querySelector('.cname').textContent + '|' + (c.querySelector('.bio')?.className || '')));
const ov = await page.textContent('.cmp .overlap');
check('compare: two artists side by side with bios', cols.length === 2 && cols[0].startsWith(A[C.a.a].name) && cols[1].startsWith(A[C.b.a].name) && cols.every(c => c.includes('bio')), cols.join(' / '));
check('compare: overlap minutes', ov.includes(`重叠 ${C.ov} 分钟`), ov);
const box = await page.$$eval('.ccol', cs => cs.map(c => Math.round(c.getBoundingClientRect().top)));
check('compare: columns are side by side', box.length === 2 && box[0] === box[1]);
await page.screenshot({ path: path.join(OUT, 'd-compare.png'), fullPage: true });
// Bio follows the UI language: zh UI → Chinese first, English original folded away.
const cbio = await page.$$eval('.ccol', cs => cs.map(c => [...c.querySelectorAll('.bio')].map(b => b.className + (b.closest('details.orig') ? '(orig)' : '')).join(',')));
check('compare: bios follow UI language (zh, original folded)', cbio.every(x => /^bio (zh,bio en\(orig\)|en)$/.test(x)), cbio.join(' / '));
// after the first set ended, it drops out of next stops
await page.clock.setSystemTime(new Date(ms(C.a.end) + MIN));
await page.goto(URL_ + '#map');
await page.waitForSelector('#mine');
await page.check('#mine');
await page.waitForSelector('.onnow.mine');
const mine2 = (await page.$$eval('.onnow.mine .srow .name', n => n.map(x => x.textContent))).join('|');
const tAfter = ms(C.a.end) + MIN;
check('next stops: ended favourite dropped, still-running one kept', !mine2.includes(A[C.a.a].name) && mine2.includes(A[C.b.a].name) === (ms(C.b.end) > tAfter),
  `${A[C.b.a].name} ends ${C.b.end}`);
check('no page errors (4)', !page.errors.length, page.errors.join('; '));
await page.context().close();

// ---- 5. favourites are per session; old artist-id favourites are migrated ----
{
  const cnt = {};
  for (const s of data.sessions) if (s.kind !== 'hours') cnt[s.a] = (cnt[s.a] || 0) + 1;
  const M = Object.keys(cnt).find(a => cnt[a] >= 2);
  page = await newPage(tBefore);
  await page.goto(URL_ + '#a/' + M);
  await page.waitForSelector('.sess li .star');
  await page.click('.sess li:first-child .star');
  const pressed = await page.$$eval('.sess li .star', b => b.map(x => x.getAttribute('aria-pressed')));
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('wf.favs')));
  check('favourites: starring one session leaves the other sessions unstarred',
    pressed[0] === 'true' && pressed.slice(1).every(p => p === 'false') && stored.length === 1 && stored[0].startsWith(M + '@'), `${A[M].name}: ${pressed.join(',')} ${stored}`);
  await page.context().close();
  page = await newPage(tBefore, [M]);
  const mig = await page.evaluate(() => JSON.parse(localStorage.getItem('wf.favs')));
  check('favourites: old artist favourite migrated to each of its sessions',
    mig.length === cnt[M] && mig.every(k => k.startsWith(M + '@')), mig.join(' '));
  check('no page errors (5)', !page.errors.length, page.errors.join('; '));
  await page.context().close();
}

// ---- 6. districts + "my location" (SIMULATED positions; not a field test) ----
{
  const byN = n => Object.entries(V).find(([, v]) => v.name === n);
  const [fsId, FS] = byN('Forest Stage'), [, OD] = byN('Oracle Den');
  const lat0 = (Math.min(...Object.values(V).filter(v => v.geo).map(v => v.lat)) + Math.max(...Object.values(V).filter(v => v.geo).map(v => v.lat))) / 2;
  const kx = 111320 * Math.cos(lat0 * Math.PI / 180), ky = 110574;
  const vec = (a, b) => [(b.lon - a.lon) * kx, (b.lat - a.lat) * ky];
  const bear = (a, b) => { const [dx, dy] = vec(a, b); return (Math.round(Math.atan2(dx, dy) * 180 / Math.PI) + 360) % 360; };
  const DIRS = '北,东北,东,东南,南,西南,西,西北'.split(',');
  const locText = p => p.textContent('.locbar').then(t => t.replace(/\s+/g, ' '));
  const meShown = p => p.evaluate(() => !document.querySelector('.me').hasAttribute('hidden'));

  page = await newPage(tBefore, [], null, { geo: { latitude: OD.lat, longitude: OD.lon, accuracy: 20 } });
  await page.click('#tab-map');
  await page.waitForSelector('.mapbox svg');
  const dist = await page.$$eval('.bm-dist', e => e.length);
  const dl = await page.$$eval('.pl-dist', e => e.filter(x => getComputedStyle(x).display !== 'none').map(x => x.textContent));
  check('basemap: named districts from the official map (tinted, labelled at overview)', dist >= 8 && dl.includes('Living Village') && dl.includes('Wonderness'), `${dist} areas; ${dl.join(', ')}`);
  check('no raster layer when data/hd/ is absent (production)', await page.locator('.hd, .rastbtn').count() === 0);
  await page.click('.locbtn');
  await page.waitForFunction(() => !document.querySelector('.me').hasAttribute('hidden'));
  let lt = await locText(page);
  check('location (sim): dot + accuracy circle on the map, accuracy shown', await meShown(page) && lt.includes('±20 米')
    && Math.abs(await page.$eval('.me .acc', c => +c.getAttribute('r')) - 20) < .01, lt.slice(0, 60));
  check('location (sim): without a stage selected, asks to tap one', lt.includes('点选地图上的舞台'));
  // as when tapping the stage name in the timetable (fly to the stage)
  await page.evaluate(id => { mapState.sel = id; mapState.fly = true; location.replace('#map/' + id); }, fsId);
  await page.waitForFunction(() => document.querySelector('.locbar .locto'));
  const inView = await page.evaluate(id => {
    const r = document.querySelector('.mapbox svg').getBoundingClientRect(), inside = e => { const b = e.getBoundingClientRect(); return b.left >= r.left && b.right <= r.right && b.top >= r.top && b.bottom <= r.bottom; };
    return [inside(document.querySelector('.medot')), inside(document.querySelector(`.mk[data-v="${id}"] circle`))];
  }, fsId);
  check('location (sim): map frames both "me" and the selected stage', inView.every(Boolean), inView.join(','));
  lt = await locText(page);
  const d1 = Math.hypot(...vec(OD, FS)), b1 = bear(OD, FS);
  const shownD = +(lt.match(/直线 (\d+) m/) || [])[1];
  check('location (sim): straight-line distance + direction to the selected stage', Math.abs(shownD - d1) <= 10 && lt.includes(DIRS[Math.round(b1 / 45) % 8]) && lt.includes('直线指引'),
    `${lt.match(/到 .*?°）/)?.[0]} (expected ≈${Math.round(d1)} m, ${b1}°)`);
  check('location (sim): dashed straight line to the stage, labelled as not a route', await page.locator('.me .beeline:not([hidden])').count() === 1 && lt.includes('不是步行路线'));
  // walk 60 % of the way towards the stage
  const mid = { latitude: OD.lat + (FS.lat - OD.lat) * .6, longitude: OD.lon + (FS.lon - OD.lon) * .6, accuracy: 12 };
  await page.context().setGeolocation(mid);
  await page.waitForFunction(t => !document.querySelector('.locbar').textContent.includes(t), String(shownD));
  const shownD2 = +((await locText(page)).match(/直线 (\d+) m/) || [])[1];
  check('location (sim): updates while walking', Math.abs(shownD2 - d1 * .4) <= 10, `${shownD} m → ${shownD2} m`);
  // heading arrow from the compass (simulated deviceorientation events; stage is due east)
  const orient = alpha => page.evaluate(a => {
    const type = 'ondeviceorientationabsolute' in window ? 'deviceorientationabsolute' : 'deviceorientation';
    dispatchEvent(new DeviceOrientationEvent(type, { alpha: a, beta: 0, gamma: 0, absolute: true }));
  }, alpha);
  await orient(270); // phone facing east
  await page.waitForFunction(() => document.querySelector('.locrel'));
  const hd1 = await page.$eval('.medot .hdg', g => [g.hasAttribute('hidden'), g.getAttribute('transform')]);
  check('heading (sim compass): arrow on the dot points east, stage "正前方"', !hd1[0] && hd1[1] === 'rotate(90.0)' && (await locText(page)).includes('舞台在你正前方'), hd1.join(' '));
  await orient(0); // facing north → stage on the right
  await page.waitForFunction(() => document.querySelector('.locrel')?.textContent.includes('右侧'));
  check('heading (sim compass): turning updates arrow and "右侧"', await page.$eval('.medot .hdg', g => g.getAttribute('transform')) === 'rotate(0.0)');
  await page.screenshot({ path: path.join(OUT, 'f-location.png') });
  await page.context().setGeolocation({ ...mid, accuracy: 250 });
  await page.waitForFunction(() => document.querySelector('.locbar').textContent.includes('精度较差'));
  check('location (sim): poor accuracy flagged', (await locText(page)).includes('±250 米'));
  await page.context().setGeolocation({ latitude: 13.7563, longitude: 100.5018, accuracy: 30 }); // Bangkok
  await page.waitForFunction(() => document.querySelector('.locbar').textContent.includes('不在节日现场'));
  check('location (sim): off site → message, no dot on the map', !(await meShown(page)), (await locText(page)).slice(0, 50));
  await page.click('.locbar .linkbtn');
  check('location: "停止定位" hides the bar and the dot', await page.locator('.locbar[hidden]').count() === 1 && !(await meShown(page)));
  check('no page errors (6a)', !page.errors.length, page.errors.join('; '));
  await page.context().close();

  // heading from GPS course while walking (no compass): walking south, stage due east → on your left
  page = await newPage(tBefore, [], null, { geoArg: [OD.lat, OD.lon], geoInit: ([lat, lon]) => {
    Object.defineProperty(navigator, 'geolocation', { value: {
      watchPosition: ok => { setTimeout(() => ok({ coords: { latitude: lat, longitude: lon, accuracy: 10, heading: 180, speed: 1.2 }, timestamp: Date.now() }), 50); return 1; },
      clearWatch() {}, getCurrentPosition() {} } });
  } });
  await page.click('#tab-map');
  await page.waitForSelector('.mapbox svg');
  await page.click('.locbtn');
  await page.evaluate(id => location.replace('#map/' + id), fsId);
  await page.waitForFunction(() => document.querySelector('.locrel'));
  check('heading (sim GPS course): arrow south, "按你行走的方向…左侧"', await page.$eval('.medot .hdg', g => g.getAttribute('transform')) === 'rotate(180.0)'
    && (await locText(page)).includes('按你行走的方向：舞台在你左侧'), (await page.textContent('.locrel')));
  check('no page errors (6e)', !page.errors.length, page.errors.join('; '));
  await page.context().close();

  // permission denied (no grant in this context → Chromium denies)
  page = await newPage(tBefore);
  await page.click('#tab-map');
  await page.waitForSelector('.mapbox svg');
  await page.click('.locbtn');
  await page.waitForFunction(() => document.querySelector('.locbar').textContent.includes('定位权限'));
  const mk = await page.$eval('.mk.t1', m => m.dataset.v);
  await page.evaluate(id => location.replace('#map/' + id), mk);
  await page.waitForSelector('#vpanel');
  const still = (await page.textContent('#vpanel h2')) === V[mk].name;
  await page.click('#tab-list');
  check('location denied: message shown; map panel and timetable still work', still && await page.locator('#timeline .card').count() > 0);
  check('no page errors (6b)', !page.errors.length, page.errors.join('; '));
  await page.context().close();

  // no signal (POSITION_UNAVAILABLE, then TIMEOUT), stubbed geolocation API
  page = await newPage(tBefore, [], null, { geoInit: () => {
    const err = c => ({ code: c, message: 'sim', PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 });
    Object.defineProperty(navigator, 'geolocation', { value: {
      watchPosition: (ok, bad) => { setTimeout(() => bad(err(2)), 100); setTimeout(() => bad(err(3)), 300); return 1; },
      clearWatch() {}, getCurrentPosition: (ok, bad) => bad(err(2)) } });
  } });
  await page.click('#tab-map');
  await page.waitForSelector('.mapbox svg');
  await page.click('.locbtn');
  await page.waitForTimeout(500);
  lt = await locText(page);
  check('location no signal: "暂时无法定位…仍在重试", map still usable', lt.includes('暂时无法定位') && await page.locator('.mk').count() > 10 && !(await meShown(page)), lt.slice(0, 40));
  check('no page errors (6c)', !page.errors.length, page.errors.join('; '));
  await page.context().close();

  // sticky filter bar on the timetable
  page = await newPage(tBefore);
  await page.waitForSelector('#timeline .card');
  const before = await page.$eval('.filters', f => f.classList.contains('stuck'));
  await page.mouse.wheel(0, 1500); await page.waitForTimeout(300);
  const st = await page.evaluate(() => { const f = document.querySelector('.filters').getBoundingClientRect(), t = document.querySelector('.top').getBoundingClientRect();
    return { gap: Math.abs(f.top - t.bottom), stuck: document.querySelector('.filters').classList.contains('stuck'), y: scrollY }; });
  await page.fill('#q', 'yoga');
  check('timetable: filter bar sticks under the header while scrolling (search usable)', !before && st.stuck && st.gap < 1 && st.y > 500
    && await page.$eval('.filters', f => f.getBoundingClientRect().top >= 0), JSON.stringify(st));
  check('no page errors (6f)', !page.errors.length, page.errors.join('; '));
  await page.context().close();

  // optional local-preview raster (only when scripts/sitemap/warp-raster.py has been run locally)
  if (fs.existsSync(path.join(ROOT, 'site/data/hd/index.json'))) {
    page = await newPage(tBefore, [], null, { hd: true });
    await page.click('#tab-map');
    await page.waitForSelector('.mapbox svg.raster .hd image');
    for (let i = 0; i < 4; i++) await page.click('.zoom button >> nth=0');
    await page.waitForFunction(() => document.querySelectorAll('.hd .tiles image').length > 0);
    const tiles = await page.$$eval('.hd .tiles image', t => t.map(x => x.dataset.k));
    const loaded = await page.evaluate(() => Promise.all([...document.querySelectorAll('.hd .tiles image')].map(i => fetch(i.getAttribute('href')).then(r => r.ok))));
    check('raster (local preview): full-res tiles load when zoomed in', tiles.length > 0 && tiles.every(k => k.startsWith('0/')) && loaded.every(Boolean), tiles.slice(0, 4).join(' '));
    check('raster: overlay labels hidden over the image text', await page.$$eval('.mk .lbl', l => l.filter(x => getComputedStyle(x).display !== 'none').length) === 0
      && await page.$eval('.bmnames', g => getComputedStyle(g).display) === 'none');
    await page.screenshot({ path: path.join(OUT, 'g-raster.png') });
    await page.click('.rastbtn');
    check('raster: toggle back to the simplified map', !(await page.$eval('.mapbox svg', s => s.classList.contains('raster'))) && await page.locator('.hd .tiles image').count() === 0);
    check('no page errors (6d)', !page.errors.length, page.errors.join('; '));
    await page.context().close();
  } else console.log('SKIP  raster checks (site/data/hd/ not generated)');
}

await browser.close();
server.kill();
const failed = results.filter(r => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed. Screenshots: ${OUT}`);
process.exit(failed ? 1 : 0);
