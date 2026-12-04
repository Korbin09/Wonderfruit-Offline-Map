#!/usr/bin/env node
// End-to-end offline acceptance test (real browser).
//  1. serve site/ under /Wonderfruit-Offline-Map/ (like GitHub Pages), open it online
//  2. tap "download offline guide", wait for success, close the browser
//  3. STOP the server and set the browser offline, reopen with the same profile
//  4. check: list renders, language switch both ways, overnight sets,
//     and an artist bio that was never opened before
//
// Playwright is NOT a project dependency. Install it anywhere and point PW_DIR at it:
//   mkdir -p /tmp/pw && (cd /tmp/pw && npm i playwright)
//   PW_DIR=/tmp/pw node tests/offline-test.mjs
// Uses the installed Google Chrome (channel "chrome"); set PW_CHANNEL= to use bundled Chromium.
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(process.env.PW_DIR ? path.resolve(process.env.PW_DIR) + '/' : import.meta.url);
const { chromium } = require('playwright');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 8765, BASE = 'Wonderfruit-Offline-Map';
// SITE_URL=https://… runs against a deployed site (offline = browser offline mode only).
const SITE_URL = process.env.SITE_URL;
const URL_ = SITE_URL || `http://127.0.0.1:${PORT}/${BASE}/`;
const OUT = process.env.SHOT_DIR || path.join(os.tmpdir(), 'wf-offline-test');
fs.mkdirSync(OUT, { recursive: true });

const data = SITE_URL ? await (await fetch(new URL('data/schedule.json', SITE_URL))).json()
  : JSON.parse(fs.readFileSync(path.join(ROOT, 'site/data/schedule.json'), 'utf8'));
const A = data.artists;
// An after-midnight set (start before 06:00, festival day = previous date) with a bio.
const late = data.sessions.find(s => s.kind === 'set' && s.start.slice(0, 10) !== s.day && A[s.a].bio.length);
// A set that crosses midnight (starts before 00:00, ends after).
const cross = data.sessions.find(s => s.kind === 'set' && s.overnight && s.start.slice(0, 10) === s.day && A[s.a].cats.includes('music'));
const bioText = A[late.a].bio[0].map(r => r[0]).join('').slice(0, 40);

const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const rowFor = (page, name) => page.locator('#timeline .card').filter({ has: page.locator('.name', { hasText: new RegExp('^' + esc(name)) }) }).first();
const results = [];
const check = (name, ok, extra = '') => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + extra : ''}`); };

function startServer() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wfserve-'));
  fs.symlinkSync(path.join(ROOT, 'site'), path.join(root, BASE));
  const p = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1', '--directory', root], { stdio: 'ignore' });
  return new Promise(r => setTimeout(() => r(p), 800));
}

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'wfprofile-'));
const launch = () => chromium.launchPersistentContext(profile, {
  channel: process.env.PW_CHANNEL ?? 'chrome', headless: true,
  viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
  locale: 'zh-CN', serviceWorkers: 'allow',
});

const server = SITE_URL ? null : await startServer();
let ctx = await launch();
let page = ctx.pages()[0] || await ctx.newPage();

// ---- Phase 1: online, download ----
await page.goto(URL_);
await page.waitForSelector('#timeline .card');
// First visit, no reload: tap the top download prompt like a new user would.
// The SW also pre-caches on install, so the top prompt may already have hidden itself.
await page.waitForFunction(() => !document.querySelector('#dl-top').hidden || /已可离线使用/.test(document.querySelector('#dl-status').textContent), null, { timeout: 30000 });
const promptShown = await page.isVisible('#dl-top');
console.log(`info  first visit: top prompt ${promptShown ? 'shown' : 'already hidden (SW pre-cached on install)'}`);
await page.evaluate(() => { document.querySelector('#dl-status').textContent = ''; });
await page.click(promptShown ? '#dl-top' : '#dl');
await page.waitForFunction(() => /已可离线使用|Ready offline/.test(document.querySelector('#dl-status').textContent), null, { timeout: 180000 });
check('online: download completes', true, await page.textContent('#dl-status'));
check('online: top prompt hidden after download', await page.isHidden('#dl-top'));
await page.screenshot({ path: path.join(OUT, '1-online.png') });
await ctx.close();

// ---- Phase 2: server gone + browser offline, reopen ----
server?.kill();
await new Promise(r => setTimeout(r, 500));
ctx = await launch();
await ctx.setOffline(true);
page = ctx.pages()[0] || await ctx.newPage();
await page.goto(URL_);
await page.waitForSelector('#timeline .card', { timeout: 15000 });
check('offline: reopened page renders timeline', (await page.$$('#timeline .card')).length > 0, `${(await page.$$('#timeline .card')).length} cards`);
await page.waitForTimeout(800);
const av = await page.evaluate(() => [document.querySelectorAll('#timeline .av img').length, document.querySelectorAll('#timeline .av.loaded').length]);
check('offline: avatars load from cache', av[0] > 0 && av[1] > 0, `${av[1]} loaded of ${av[0]} in view`);
check('offline: zh UI', (await page.textContent('#title')).includes('离线日程'));

await page.click('#lang');
await page.waitForFunction(() => document.querySelector('#title').textContent.includes('Timetable'));
check('offline: switch to English', (await page.textContent('#days')).includes('Thu'));
await page.click('#lang');
await page.waitForFunction(() => document.querySelector('#title').textContent.includes('离线日程'));
check('offline: switch back to Chinese', (await page.textContent('#days')).includes('周四'));

// Cross-midnight: a set that starts before midnight and ends after
await page.click(`.days button[data-day="${cross.day}"]`);
const crossRow = rowFor(page, A[cross.a].name);
const crossTxt = (await crossRow.textContent()).replace(/\s+/g, ' ');
check('offline: set crossing midnight shows end + 次日', crossTxt.includes(cross.start.slice(11, 16)) && crossTxt.includes(cross.end.slice(11, 16)) && crossTxt.includes('次日'),
  `${A[cross.a].name}: ${crossTxt.slice(0, 60)}`);

// After-midnight set listed under the previous festival day
await page.click(`.days button[data-day="${late.day}"]`);
const sepTxt = await page.locator('.sep').first().textContent().catch(() => '');
const lateRow = rowFor(page, A[late.a].name);
const lateTxt = (await lateRow.textContent()).replace(/\s+/g, ' ');
check('offline: after-midnight set grouped under previous day', sepTxt.includes('午夜之后') && lateTxt.includes(late.start.slice(11, 16)),
  `${A[late.a].name} ${late.start} in day ${late.day}; sep="${sepTxt}"`);
await lateRow.scrollIntoViewIfNeeded();
await page.screenshot({ path: path.join(OUT, '2-offline-late.png') });

// Never-opened artist bio
// Single-stage list, offline
const venueName = data.venues[late.v]?.name;
if (venueName) {
  await page.click(`#venues button:text-is("${venueName}")`);
  await page.waitForSelector('.slist .card, .tl.agenda .card');
  check('offline: single-stage timeline renders', await rowFor(page, A[late.a].name).count() > 0, venueName);
  await page.screenshot({ path: path.join(OUT, '2b-offline-stage.png') });
}
// Stage × time grid, offline: every event of the day in its stage column, nothing clipped.
await page.click('#mode button:nth-child(2)');
await page.waitForSelector('.gwrap .gev');
const gr = await page.evaluate(a => {
  const ev = [...document.querySelectorAll('.gev')];
  const clip = ev.filter(e => e.querySelector('.nm').getBoundingClientRect().bottom > e.getBoundingClientRect().bottom + 0.5).length;
  const w = document.querySelector('.gwrap').getBoundingClientRect(), tabs = document.querySelector('#tabs').getBoundingClientRect();
  return { ev: ev.length, cols: document.querySelectorAll('.gv').length, clip, has: ev.some(e => e.dataset.a === a), chips: document.querySelector('#venues').hidden,
    stars: ev.filter(e => e.querySelector('.star')).length, fits: w.bottom <= tabs.top && w.bottom <= innerHeight };
}, late.a);
check('offline: stage × time grid (all stages, no clipped cells, box fits above tab bar, stars)',
  gr.ev > 20 && gr.cols > 5 && !gr.clip && gr.has && gr.chips && gr.stars === gr.ev && gr.fits, JSON.stringify(gr));
// Star on a grid cell favourites that session only, without leaving the grid.
await page.click('.gev .star');
const gf = await page.evaluate(() => ({ fav: document.querySelectorAll('.gev.fav').length, ls: JSON.parse(localStorage.getItem('wf.favs')).length }));
check('offline: star in the grid favourites one session', gf.fav === 1 && gf.ls === 1, JSON.stringify(gf));
await page.click('.gev.fav .star');
await page.screenshot({ path: path.join(OUT, '2c-offline-grid.png') });
await page.click('#mode button:nth-child(1)');
await page.waitForSelector('.slist .card, .tl.agenda .card');
await rowFor(page, A[late.a].name).click();
await page.waitForSelector('.detail .bio');
const bios = await page.$$eval('.detail .bio', els => els.map(e => e.className + (e.closest('details.orig') ? '(orig)' : '') + '|' + e.textContent));
// zh UI: Chinese bio shown, English original folded in <details> (or English only if untranslated)
check('offline: never-opened artist bio loads (zh UI: Chinese, English folded)',
  bios.length === 2 ? bios[0].startsWith('bio zh|') && /[一-鿿]/.test(bios[0]) && bios[1].startsWith('bio en(orig)|') && bios[1].includes(bioText)
    : bios.length === 1 && bios[0].startsWith('bio en|') && bios[0].includes(bioText), `"${bioText}…" ${bios.map(b => b.split('|')[0]).join(',')}`);
await page.screenshot({ path: path.join(OUT, '3-offline-detail.png') });
await page.click('#lang');
await page.waitForFunction(() => document.querySelector('.detail h3')?.textContent.includes('Sessions'));
const order = await page.$$eval('.detail .bio', els => els.map(e => e.className));
const noZh = await page.$$eval('.detail .bio', els => els.every(e => !/[一-鿿]/.test(e.textContent)));
check('offline: English UI shows English bio only, no Chinese', order.join(',') === 'bio en' && noZh, order.join(','));
await page.screenshot({ path: path.join(OUT, '4-offline-detail-en.png') });

// Map, offline: basemap drawn, and a stage that was never opened before can be tapped and viewed
await page.click('#lang'); // back to Chinese
await page.click('#tab-map');
await page.waitForSelector('svg.map .mk');
const basePaths = await page.$$eval('svg.map path', els => els.length);
const lakes = await page.$$eval('svg.map path.bm-water', els => els.length);
const fac = await page.evaluate(() => ['wc', 'med', 'water', 'atm', 'info'].map(k => document.querySelectorAll('svg.map .poi-' + k).length).concat(document.querySelectorAll('.fkey > span').length));
check('offline: facilities (WC, first aid, water, ATM, info) on map + key', fac[0] >= 5 && fac[1] >= 1 && fac[2] >= 5 && fac[3] >= 1 && fac[4] >= 1 && fac[5] === 5, fac.join('/'));
check('offline: map + basemap (official map redraw) render', basePaths > 10 && lakes > 0 && await page.locator('.attrib', { hasText: /官方(节日)?地图/ }).count() > 0, `${basePaths} paths, ${lakes} lakes`);
// Local preview only: when site/data/hd/ exists the download also cached the official raster; zoom in offline.
if (await page.locator('svg.map.raster').count()) {
  for (let i = 0; i < 4; i++) await page.click('.zoom button >> nth=0');
  await page.waitForFunction(() => document.querySelectorAll('.hd .tiles image').length > 0);
  const ok = await page.evaluate(() => Promise.all([...document.querySelectorAll('.hd .tiles image')].map(i => fetch(i.getAttribute('href')).then(r => r.ok && r.headers.get('content-type') === 'image/webp', () => false))));
  check('offline (local preview): HD map tiles served from cache when zoomed in', ok.length > 0 && ok.every(Boolean), `${ok.length} tiles`);
  for (let i = 0; i < 4; i++) await page.click('.zoom button >> nth=1');
}
const tgt = await page.evaluate(skip => {
  const tabs = document.querySelector('#tabs').getBoundingClientRect().top;
  for (const m of document.querySelectorAll('svg.map .mk')) {
    if (m.dataset.v === skip) continue;
    const r = m.querySelector('.dot').getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
    if (y > 0 && y < tabs - 120 && document.elementFromPoint(x, y)?.closest('.mk') === m) return { v: m.dataset.v, x, y };
  }
}, late.v);
if (tgt) {
  await page.touchscreen.tap(tgt.x, tgt.y);
  await page.waitForFunction(v => document.querySelector('#vpanel')?.dataset.v === v, tgt.v, { timeout: 5000 }).catch(() => {});
  const ok = await page.evaluate(v => document.querySelector('#vpanel')?.dataset.v === v, tgt.v);
  const ptxt = ok ? (await page.textContent('#vpanel')).replace(/\s+/g, ' ') : '';
  const vSessions = data.sessions.filter(s => s.v === tgt.v);
  const hasSet = vSessions.some(s => ptxt.includes(A[s.a]?.name));
  check('offline: never-opened stage panel (name + programme)', ok && ptxt.includes(data.venues[tgt.v].name) && (hasSet || !vSessions.length), `${data.venues[tgt.v].name}: ${ptxt.slice(0, 80)}`);
  await page.screenshot({ path: path.join(OUT, '5-offline-map.png') });
} else check('offline: never-opened stage panel (name + programme)', false, 'no tappable marker');
// Deep link straight to another stage (schedule → map path), offline
const other = Object.keys(data.venues).find(v => v !== late.v && v !== tgt?.v && data.sessions.some(s => s.v === v && s.kind === 'set'));
await page.goto(URL_ + '#map/' + other);
await page.reload();
await page.waitForFunction(v => document.querySelector('#vpanel')?.dataset.v === v, other, { timeout: 15000 }).catch(() => {});
check('offline: reload on #map/<stage> shows that stage', (await page.textContent('#vpanel h2').catch(() => '')) === data.venues[other].name, data.venues[other].name);

await ctx.close();
fs.rmSync(profile, { recursive: true, force: true });
const failed = results.filter(r => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed. Screenshots: ${OUT}`);
process.exit(failed ? 1 : 0);
