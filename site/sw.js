'use strict';
// Service worker: makes the whole guide (shell, full schedule incl. all bios,
// both language packs) available offline.
// Bump VERSION whenever a shell file (html/css/js/icons/i18n) changes.
// Note: Cloudflare Pages 308-redirects /index.html -> /, so we cache './' only,
// and never store a redirected response (browsers reject those for navigations).
const VERSION = 'v20';
const CACHE = 'wf-guide-' + VERSION;
const IMG_CACHE = 'wf-img';
const AV_CACHE = 'wf-avatars'; // not versioned: survives shell updates
const AV_INDEX = 'avatars/index.json';
// Optional high-res official map tiles (data/hd/): LOCAL PREVIEW ONLY, never deployed. When the
// folder exists they are cached like avatars; when it doesn't (production), nothing happens.
const HD_CACHE = 'wf-hd';
const HD_INDEX = 'data/hd/index.json';
const IMG_MAX = 250;
const DATA = 'data/schedule.json';
const ASSETS = [
  './', 'style.css', 'app.js', 'map.js', 'manifest.webmanifest',
  'i18n/zh.json', 'i18n/en.json', DATA, 'data/bios-zh.json', 'data/basemap.json', AV_INDEX,
  'fonts/jost-latin.woff2', 'fonts/jost-latin-ext.woff2',
  'icons/icon.svg', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png',
];
const abs = p => new URL(p, self.registration.scope).href;

async function downloadAll() {
  const cache = await caches.open(CACHE);
  let bytes = 0;
  // Fetch everything first; only write once all succeeded, so a half-failed
  // download never replaces good cached copies.
  const got = await Promise.all(ASSETS.map(async p => {
    const r = await fetch(abs(p), { cache: 'reload' });
    if (!r.ok) throw new Error(`${p}: HTTP ${r.status}`);
    const buf = await r.arrayBuffer();
    bytes += buf.byteLength;
    return [p, new Response(buf, { status: 200, headers: r.headers })];
  }));
  await Promise.all(got.map(([p, r]) => cache.put(abs(p), r)));
  return bytes;
}

const avatarIds = async () => {
  const r = await (await caches.open(CACHE)).match(abs(AV_INDEX));
  return r ? Object.keys(await r.json()) : [];
};
// Avatar thumbnails (~700 small files) go into their own cache. Missing ones
// are fetched in small batches; individual failures are tolerated (the page
// shows initials instead). Avatars of removed entries are deleted.
async function downloadAvatars() {
  const ids = await avatarIds();
  const cache = await caches.open(AV_CACHE);
  const want = new Set(ids.map(id => abs(`avatars/${id}.webp`)));
  const have = new Set((await cache.keys()).map(k => k.url));
  for (const u of have) if (!want.has(u)) await cache.delete(u);
  const todo = [...want].filter(u => !have.has(u));
  let bytes = 0, failed = 0;
  for (let i = 0; i < todo.length; i += 16) {
    await Promise.all(todo.slice(i, i + 16).map(async u => {
      try {
        const r = await fetch(u);
        if (!r.ok || r.redirected) throw 0;
        const buf = await r.arrayBuffer();
        bytes += buf.byteLength;
        await cache.put(u, new Response(buf, { status: 200, headers: { 'content-type': 'image/webp' } }));
      } catch { failed++; }
    }));
  }
  return { bytes, failed, total: want.size };
}
const isJSON = r => r.ok && !r.redirected && /json/.test(r.headers.get('content-type') || '');
async function downloadHd() {
  let idx, text;
  try { const r = await fetch(abs(HD_INDEX), { cache: 'reload' }); if (!isJSON(r)) return 0; text = await r.text(); idx = JSON.parse(text); } catch { return 0; }
  if (!idx?.levels) return 0;
  const cache = await caches.open(HD_CACHE);
  const old = await cache.match(abs(HD_INDEX));
  if (old && await old.text() !== text) for (const k of await cache.keys()) await cache.delete(k); // tiles were rebuilt
  const files = [idx.overview.file, ...idx.levels.flatMap(l => Array.from({ length: l.cols * l.rows }, (_, i) => `${l.z}/${i % l.cols}_${Math.floor(i / l.cols)}.webp`))];
  const have = new Set((await cache.keys()).map(k => k.url));
  const todo = files.map(f => abs('data/hd/' + f)).filter(u => !have.has(u));
  let bytes = 0;
  for (let i = 0; i < todo.length; i += 16) await Promise.all(todo.slice(i, i + 16).map(async u => {
    try { const r = await fetch(u); if (!r.ok || r.redirected) return; const b = await r.arrayBuffer(); bytes += b.byteLength;
      await cache.put(u, new Response(b, { status: 200, headers: { 'content-type': 'image/webp' } })); } catch {}
  }));
  await cache.put(abs(HD_INDEX), new Response(text, { status: 200, headers: { 'content-type': 'application/json' } }));
  return bytes;
}
async function hdCacheFirst(req) {
  const cache = await caches.open(HD_CACHE);
  const key = req.url.split('?')[0];
  const hit = await cache.match(key);
  if (hit) return hit;
  try {
    const res = await fetch(req);
    if (res.ok && !res.redirected && !/html/.test(res.headers.get('content-type') || '')) await cache.put(key, res.clone());
    return res;
  } catch { return new Response('', { status: 504 }); }
}
async function avatarsComplete() {
  const ids = await avatarIds();
  const n = (await (await caches.open(AV_CACHE)).keys()).length;
  return ids.length > 0 && n >= ids.length;
}

self.addEventListener('install', e => {
  e.waitUntil(downloadAll().then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('wf-guide-') && k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('message', e => {
  const port = e.ports[0];
  if (!port) return;
  const { type } = e.data || {};
  if (type === 'status') {
    e.waitUntil((async () => {
      const cache = await caches.open(CACHE);
      const have = await Promise.all(ASSETS.map(p => cache.match(abs(p))));
      const core = have.every(Boolean);
      port.postMessage({ complete: core && await avatarsComplete(), core, version: VERSION });
    })());
  } else if (type === 'download') {
    e.waitUntil(downloadAll()
      .then(async bytes => {
        const av = await downloadAvatars();
        const hd = await downloadHd();
        port.postMessage({ ok: true, bytes: bytes + av.bytes + hd, avatarsFailed: av.failed });
      })
      .catch(err => port.postMessage({ ok: false, error: String(err) })));
  }
});

async function notifyClients(msg) {
  for (const c of await self.clients.matchAll()) c.postMessage(msg);
}

// Serve cached copy immediately; refresh in background. Tell the page if the
// programme actually changed (not just a new fetchedAt).
async function staleWhileRevalidate(req, isData) {
  const cache = await caches.open(CACHE);
  const key = new URL(req.url); key.search = '';
  const cached = await cache.match(key.href);
  const update = fetch(req, { cache: 'no-cache' }).then(async res => {
    if (!res.ok || res.redirected) return res;
    if (isData && cached) {
      try {
        const [a, b] = await Promise.all([cached.clone().json(), res.clone().json()]);
        if (a.meta?.sourceUpdatedAt !== b.meta?.sourceUpdatedAt || JSON.stringify(a.meta?.counts) !== JSON.stringify(b.meta?.counts))
          notifyClients({ type: 'data-updated' });
      } catch {}
    }
    await cache.put(key.href, res.clone());
    return res;
  }).catch(() => null);
  return cached || (await update) || new Response('offline', { status: 503 });
}

async function avatarCacheFirst(req) {
  const cache = await caches.open(AV_CACHE);
  const key = req.url.split('?')[0];
  const hit = await cache.match(key);
  if (hit) return hit;
  try {
    const res = await fetch(req);
    if (res.ok && !res.redirected) await cache.put(key, res.clone());
    return res;
  } catch {
    return new Response('', { status: 504 });
  }
}

async function imageCacheFirst(req) {
  const cache = await caches.open(IMG_CACHE);
  const hit = await cache.match(req);
  if (hit) return hit;
  try {
    const res = await fetch(req);
    if (res.ok || res.type === 'opaque') {
      await cache.put(req, res.clone());
      const keys = await cache.keys();
      for (const k of keys.slice(0, Math.max(0, keys.length - IMG_MAX))) await cache.delete(k);
    }
    return res;
  } catch {
    return new Response('', { status: 504 });
  }
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === self.location.origin) {
    const rel = url.href.slice(self.registration.scope.length).split('?')[0];
    if (req.mode === 'navigate') {
      e.respondWith(caches.open(CACHE).then(c => c.match(abs('./'))).then(r => r || fetch(req)));
    } else if (rel === DATA || rel.startsWith('i18n/') || rel === 'data/bios-zh.json' || rel === 'data/basemap.json' || rel === AV_INDEX) {
      e.respondWith(staleWhileRevalidate(req, rel === DATA));
    } else if (rel.startsWith('data/hd/')) {
      e.respondWith(hdCacheFirst(req));
    } else if (rel.startsWith('avatars/')) {
      e.respondWith(avatarCacheFirst(req));
    } else {
      e.respondWith(caches.open(CACHE).then(c => c.match(req, { ignoreSearch: true })).then(r => r || fetch(req)));
    }
  } else if (url.hostname === 'a.storyblok.com') {
    e.respondWith(imageCacheFirst(req));
  }
});
