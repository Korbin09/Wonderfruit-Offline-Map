#!/usr/bin/env node
// Import of schedules shared from wonderfruit.co (schedule?id=<uuid>).
// The official share API is mocked with page.route, so this runs offline and
// does not depend on a real person's share. Covers: pasting a whole share
// message, matching official session ids to our sessions, "star all & keep in
// sync", later sync (added / removed picks, manual un-star respected),
// opening wondermap.live/?id=<uuid> and the error states.
//
//   PW_DIR=/tmp/pw node tests/import-test.mjs
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(process.env.PW_DIR ? path.resolve(process.env.PW_DIR) + '/' : import.meta.url);
const { chromium } = require('playwright');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 8768;
const URL_ = `http://127.0.0.1:${PORT}/`;
const OUT = process.env.SHOT_DIR || path.join(os.tmpdir(), 'wf-import-test');
fs.mkdirSync(OUT, { recursive: true });

const data = JSON.parse(fs.readFileSync(path.join(ROOT, 'site/data/schedule.json'), 'utf8'));
const results = [];
const check = (name, ok, extra = '') => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + extra : ''}`); };

// Fixture: 6 music sets on different days + one unknown id.
const sets = data.sessions.filter(s => s.kind === 'set' && s.u);
const pick = [];
for (const s of sets) if (!pick.some(p => p.a === s.a) && pick.length < 6) pick.push(s);
const uid = s => s.u.split(',')[0];
const SHARE = 'b93fa716-2a6f-cde8-eca4-59b682155a22';
const UNKNOWN = '00000000-0000-4000-8000-000000000000';
let api = { firstname: 'Tester', schedules: [...pick.slice(0, 5).map(uid), UNKNOWN] };
const favKey = s => s.a + '@' + s.start;

const server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1', '--directory', path.join(ROOT, 'site')], { stdio: 'ignore' });
await new Promise(r => setTimeout(r, 800));
const browser = await chromium.launch();
try {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'zh-CN', serviceWorkers: 'block' });
  let calls = 0, fail = false;
  await ctx.route('https://4aduywkbm1.execute-api.ap-southeast-1.amazonaws.com/**', route => {
    calls++;
    const ok = route.request().url().endsWith('ap-southeast-1:' + SHARE) && !fail;
    route.fulfill(ok ? { status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(api) }
      : { status: 404, headers: { 'access-control-allow-origin': '*' }, body: '{}' });
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(URL_);
  await page.waitForSelector('#import h2');
  const favs = () => page.evaluate(() => JSON.parse(localStorage.getItem('wf.favs') || '[]'));

  // bad input
  await page.fill('#import-text', 'hello');
  await page.click('#import button[type=submit]');
  check('no id -> error message', await page.locator('#import .err').count() === 1);

  // whole share message
  await page.fill('#import-text', `See what’s on my list for Wonderfruit 2026. https://wonderfruit.co/schedule?id=${SHARE}`);
  await page.click('#import button[type=submit]');
  await page.waitForSelector('.import-res h3');
  const head = await page.textContent('.import-res h3');
  check('name and count shown', head.includes('Tester') && head.includes('5'), head);
  const rows = await page.locator('.import-res li:not(.iday)').count();
  check('5 sessions matched', rows === 5, String(rows));
  check('unknown id reported', (await page.textContent('.import-res')).includes('1 场'));
  const names = await page.locator('.import-res li:not(.iday) a').allTextContents();
  check('matched the right acts', pick.slice(0, 5).every(s => names.includes(data.artists[s.a].name)));
  await page.screenshot({ path: path.join(OUT, 'import-result.png'), fullPage: false, clip: await page.locator('#import').boundingBox() });

  await page.click('.import-res .dl.alt');
  let f = await favs();
  check('star all -> 5 favourites', pick.slice(0, 5).every(s => f.includes(favKey(s))) && f.length === 5, String(f.length));
  check('sync line shown', (await page.textContent('#import')).includes('已与 Tester'));
  check('stars in result are on', await page.locator('.import-res .star[aria-pressed=true]').count() === 5);

  // user un-stars pick[0] by hand; official list drops pick[1] and adds pick[5]
  await page.evaluate(k => { const f = JSON.parse(localStorage.getItem('wf.favs')); localStorage.setItem('wf.favs', JSON.stringify(f.filter(x => x !== k))); }, favKey(pick[0]));
  api = { firstname: 'Tester', schedules: [uid(pick[0]), ...pick.slice(2, 6).map(uid)] };
  calls = 0;
  await page.reload();
  await page.waitForFunction(() => /同步完成/.test(document.querySelector('#import')?.textContent || ''));
  f = await favs();
  check('auto sync on load called API', calls >= 1);
  check('sync adds new pick', f.includes(favKey(pick[5])));
  check('sync removes dropped pick', !f.includes(favKey(pick[1])));
  check('manual un-star respected', !f.includes(favKey(pick[0])));
  check('others kept', pick.slice(2, 5).every(s => f.includes(favKey(s))), String(f.length));

  // sync failure keeps favourites
  fail = true;
  await page.click('#import .linkbtn');
  await page.waitForFunction(() => /读取失败/.test(document.querySelector('#import')?.textContent || ''));
  check('failed sync keeps favourites', (await favs()).length === f.length);
  fail = false;

  // unlink
  await page.click('#import .linkbtn >> nth=1');
  check('stop syncing', !(await page.textContent('#import')).includes('已与'));

  // ?id= link
  const p2 = await ctx.newPage();
  await p2.goto(URL_ + '?id=' + SHARE);
  await p2.waitForSelector('.import-res h3');
  check('?id= opens import with result', (await p2.locator('.import-res li:not(.iday)').count()) === 5);

  // English UI
  await p2.evaluate(() => localStorage.setItem('wf.lang', '"en"'));
  await p2.reload();
  await p2.waitForSelector('.import-res h3');
  check('English labels', (await p2.textContent('#import h2')).includes('Import'));
  check('no page errors', errors.length === 0, errors.join(' | '));
} finally {
  await browser.close();
  server.kill();
}
const failed = results.filter(r => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed. Screenshots: ${OUT}`);
process.exit(failed ? 1 : 0);
