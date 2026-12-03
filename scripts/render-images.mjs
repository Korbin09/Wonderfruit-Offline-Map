#!/usr/bin/env node
// Renders site/icons/icon.svg (chameleon logo) to PNG app icons and draws the
// 1200×630 social share image site/og.png. Dev-only: needs Playwright, which is
// NOT a project dependency — point PW_DIR at any install:
//   PW_DIR=/tmp/pw node scripts/render-images.mjs
import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module'; import { fileURLToPath } from 'node:url';
const require = createRequire(process.env.PW_DIR ? path.resolve(process.env.PW_DIR) + '/' : import.meta.url);
const { chromium } = require('playwright');
const site = new URL('../site/', import.meta.url);
const svg = fs.readFileSync(new URL('icons/icon.svg', site), 'utf8');
const svgUrl = 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64');
const font = 'data:font/woff2;base64,' + fs.readFileSync(new URL('fonts/jost-latin.woff2', site)).toString('base64');
const out = f => fileURLToPath(new URL(f, site));

const og = `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face{font-family:Jost;src:url(${font}) format('woff2');font-weight:100 900}
*{box-sizing:border-box}html,body{margin:0}
body{width:1200px;height:630px;background:#f0f4ea;font-family:Jost,'PingFang SC','Noto Sans SC',sans-serif;color:#263021;
 display:flex;align-items:center;gap:64px;padding:0 80px;position:relative;overflow:hidden}
body::before{content:"";position:absolute;right:-160px;top:-200px;width:620px;height:620px;border-radius:50%;background:#e4ebdc}
.logo{width:380px;height:380px;border-radius:84px;flex:none;box-shadow:0 18px 50px rgba(60,74,51,.25);position:relative}
.txt{position:relative}
.kick{font-size:22px;letter-spacing:.1em;white-space:nowrap;text-transform:uppercase;color:#56694a;font-weight:600}
h1{font-size:76px;line-height:1.02;margin:14px 0 18px;font-weight:600}
.sub{font-size:30px;line-height:1.3;color:#4b5644;margin:0 0 10px}
.zh{font-size:28px;color:#56694a;margin:0 0 30px}
.url{display:inline-block;background:#3c4a33;color:#f6efd9;font-size:30px;font-weight:500;padding:10px 26px;border-radius:999px}
.note{font-size:20px;color:#6e7867;margin-left:16px}
</style></head><body><img class="logo" src="${svgUrl}"><div class="txt">
<div class="kick">Wonderfruit 2026 · Pattaya · Dec 3–7</div>
<h1>Timetable &amp;<br>Offline Map</h1>
<p class="sub">Set times, lineup &amp; festival map —<br>works without signal</p>
<p class="zh">时间表 · 离线地图 · 中英双语</p>
<span class="url">wondermap.live</span><span class="note">Unofficial fan guide</span>
</div></body></html>`;

const b = await chromium.launch();
const p = await b.newPage();
const ico = [];
for (const n of [32, 48, 180, 192, 512]) {
  await p.setViewportSize({ width: n, height: n });
  await p.setContent(`<html><body style="margin:0"><img src="${svgUrl}" width="${n}" height="${n}" style="display:block"></body></html>`);
  const buf = await p.screenshot();
  if (n < 100) ico.push([n, buf]); else fs.writeFileSync(out(`icons/icon-${n}.png`), buf);
}
// favicon.ico = ICO container holding the 32 and 48 px PNGs
const head = Buffer.alloc(6 + 16 * ico.length); head.writeUInt16LE(1, 2); head.writeUInt16LE(ico.length, 4);
let off = head.length;
ico.forEach(([n, buf], i) => { const e = 6 + 16 * i; head[e] = n; head[e + 1] = n; head.writeUInt16LE(1, e + 4); head.writeUInt16LE(32, e + 6); head.writeUInt32LE(buf.length, e + 8); head.writeUInt32LE(off, e + 12); off += buf.length; });
fs.writeFileSync(out('favicon.ico'), Buffer.concat([head, ...ico.map(x => x[1])]));
await p.setViewportSize({ width: 1200, height: 630 });
await p.setContent(og, { waitUntil: 'load' });
await p.evaluate(() => document.fonts.ready);
await p.screenshot({ path: out('og.png') });
await b.close();
console.log('icons, favicon.ico + og.png written');
