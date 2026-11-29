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
const newPage = async (time, favs = [], mutate) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'zh-CN', serviceWorkers: 'block' });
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

await browser.close();
server.kill();
const failed = results.filter(r => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed. Screenshots: ${OUT}`);
process.exit(failed ? 1 : 0);
