#!/usr/bin/env node
// Chinese translations of the official (English-only) bios.
// Stored in site/data/bios-zh.json as { meta, bios: { <artistId>: { h, p:[para] } } }
// where h is a hash of the English source text: when the official bio changes,
// the translation counts as stale and is redone. No dependencies; Node >= 20.
//
//   node scripts/translate-bios.mjs status            # how many bios lack a current translation
//   node scripts/translate-bios.mjs export [n]        # write untranslated bios to .work/todo-*.json (n per file)
//   node scripts/translate-bios.mjs merge FILE...     # merge {id: [zh paragraphs]} files into bios-zh.json
//   node scripts/translate-bios.mjs prune             # drop translations whose English source changed
//   ANTHROPIC_API_KEY=... node scripts/translate-bios.mjs api   # translate missing bios via the Claude API
//
// Missing translations never break the site: the page then shows the English bio only.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCHEDULE = path.join(ROOT, 'site/data/schedule.json');
const OUT = path.join(ROOT, 'site/data/bios-zh.json');
const WORK = path.join(ROOT, '.work');
const MODEL = process.env.TRANSLATE_MODEL || 'claude-sonnet-5-5';

const paras = bio => (bio || []).map(p => p.map(r => r[0]).join('')).filter(s => s.trim());
const hash = ps => crypto.createHash('sha1').update(ps.join('\n\n')).digest('hex').slice(0, 10);

function load() {
  const sched = JSON.parse(fs.readFileSync(SCHEDULE, 'utf8'));
  let zh = { meta: {}, bios: {} };
  try { zh = JSON.parse(fs.readFileSync(OUT, 'utf8')); } catch {}
  return { sched, zh };
}

function todo(sched, zh) {
  const out = [];
  for (const [id, a] of Object.entries(sched.artists)) {
    const ps = paras(a.bio);
    if (!ps.length) continue;
    if (zh.bios[id]?.h === hash(ps)) continue;
    out.push({ id, name: a.name, p: ps });
  }
  return out;
}

function save(sched, zh) {
  // Drop translations of artists that no longer exist.
  for (const id of Object.keys(zh.bios)) if (!sched.artists[id]) delete zh.bios[id];
  zh.meta = { lang: 'zh', note: 'Unofficial machine-assisted translation of official English bios', updatedAt: new Date().toISOString(), count: Object.keys(zh.bios).length };
  const tmp = OUT + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(zh));
  fs.renameSync(tmp, OUT);
}

function accept(sched, zh, id, zp) {
  const a = sched.artists[id];
  if (!a || !Array.isArray(zp) || !zp.length || !zp.every(s => typeof s === 'string' && s.trim())) return false;
  zh.bios[id] = { h: hash(paras(a.bio)), p: zp.map(s => s.trim()) };
  return true;
}

const PROMPT = `Translate these festival programme bios (Wonderfruit, Thailand) from English into natural, concise Simplified Chinese.
Keep artist, venue, brand and place names in their original form (you may add a Chinese gloss in parentheses for well-known terms). Keep paragraph structure: one output paragraph per input paragraph.
Reply with ONLY a JSON object mapping each id to an array of Chinese paragraphs.`;

async function api(sched, zh) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) throw new Error('ANTHROPIC_API_KEY not set');
  const items = todo(sched, zh);
  console.error(`${items.length} bios to translate with ${MODEL}`);
  for (let i = 0; i < items.length; i += 15) {
    const batch = items.slice(i, i + 15);
    const input = Object.fromEntries(batch.map(b => [b.id, b.p]));
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: MODEL, max_tokens: 16000, messages: [{ role: 'user', content: `${PROMPT}\n\n${JSON.stringify(input)}` }] }),
    });
    if (!res.ok) throw new Error(`API ${res.status}: ${await res.text()}`);
    const msg = await res.json();
    const text = msg.content.filter(c => c.type === 'text').map(c => c.text).join('');
    const json = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
    let n = 0;
    for (const [id, zp] of Object.entries(json)) if (accept(sched, zh, id, zp)) n++;
    save(sched, zh); // save after each batch so progress survives failures
    console.error(`batch ${i / 15 + 1}: ${n}/${batch.length}`);
  }
}

const [cmd, ...args] = process.argv.slice(2);
const { sched, zh } = load();
if (cmd === 'status') {
  const t = todo(sched, zh);
  console.log(`translated: ${Object.keys(zh.bios).length}, missing or stale: ${t.length}`);
} else if (cmd === 'export') {
  const per = Number(args[0]) || 70;
  const t = todo(sched, zh);
  fs.mkdirSync(WORK, { recursive: true });
  for (let i = 0; i < t.length; i += per) {
    const f = path.join(WORK, `todo-${String(i / per + 1).padStart(2, '0')}.json`);
    fs.writeFileSync(f, JSON.stringify(Object.fromEntries(t.slice(i, i + per).map(b => [b.id, { name: b.name, p: b.p }])), null, 1));
    console.log(f);
  }
} else if (cmd === 'merge') {
  let n = 0, bad = 0;
  for (const f of args) {
    const json = JSON.parse(fs.readFileSync(f, 'utf8'));
    for (const [id, zp] of Object.entries(json)) accept(sched, zh, id, zp) ? n++ : bad++;
  }
  save(sched, zh);
  console.log(`merged ${n}, rejected ${bad}; now ${Object.keys(zh.bios).length} translated, ${todo(sched, zh).length} missing`);
} else if (cmd === 'prune') {
  let n = 0;
  for (const [id, z] of Object.entries(zh.bios)) {
    const a = sched.artists[id];
    if (!a || z.h !== hash(paras(a.bio))) { delete zh.bios[id]; n++; }
  }
  if (n) save(sched, zh);
  console.log(`pruned ${n} stale translations`);
} else if (cmd === 'api') {
  api(sched, zh).catch(e => { console.error(e.message); process.exit(1); });
} else {
  console.error('usage: translate-bios.mjs status | export [n] | merge FILE... | prune | api');
  process.exit(2);
}
