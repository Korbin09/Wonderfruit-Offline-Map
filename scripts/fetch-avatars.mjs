#!/usr/bin/env node
// Download small square avatar thumbnails (96x96 webp, ~1.5 KB each) for every
// programme entry into site/avatars/<id>.webp, so the timeline shows them offline
// and they are served from our own origin (cacheable by the service worker).
// site/avatars/index.json maps id -> source image URL; an avatar is re-fetched
// only when the official image changes. Failures are skipped (the page falls
// back to initials). No dependencies; Node >= 20.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(ROOT, 'site/avatars');
const INDEX = path.join(DIR, 'index.json');
const sched = JSON.parse(fs.readFileSync(path.join(ROOT, 'site/data/schedule.json'), 'utf8'));
const thumb = url => `${url}/m/96x96/smart/filters:format(webp):quality(60)`;

fs.mkdirSync(DIR, { recursive: true });
let index = {};
try { index = JSON.parse(fs.readFileSync(INDEX, 'utf8')); } catch {}

const want = Object.entries(sched.artists).filter(([, a]) => a.img && /^https:\/\/a\.storyblok\.com\//.test(a.img));
const todo = want.filter(([id, a]) => index[id] !== a.img || !fs.existsSync(path.join(DIR, id + '.webp')));
let ok = 0, fail = 0;

async function one([id, a]) {
  try {
    const res = await fetch(thumb(a.img), { signal: AbortSignal.timeout(30_000) });
    if (!res.ok || !/image\//.test(res.headers.get('content-type') || '')) throw new Error(`HTTP ${res.status}`);
    fs.writeFileSync(path.join(DIR, id + '.webp'), Buffer.from(await res.arrayBuffer()));
    index[id] = a.img; ok++;
  } catch (e) {
    fail++; console.error(`[avatars] ${a.name}: ${e.message}`);
  }
}

for (let i = 0; i < todo.length; i += 12) await Promise.all(todo.slice(i, i + 12).map(one));

// Remove avatars of entries that no longer exist / lost their image.
const keep = new Set(want.map(([id]) => id));
for (const id of Object.keys(index)) if (!keep.has(id)) { delete index[id]; fs.rmSync(path.join(DIR, id + '.webp'), { force: true }); }
for (const f of fs.readdirSync(DIR)) if (f.endsWith('.webp') && !index[f.slice(0, -5)]) fs.rmSync(path.join(DIR, f));

const sorted = Object.fromEntries(Object.keys(index).sort().map(k => [k, index[k]]));
fs.writeFileSync(INDEX, JSON.stringify(sorted));
console.error(`[avatars] fetched ${ok}, failed ${fail}, total ${Object.keys(sorted).length}`);
