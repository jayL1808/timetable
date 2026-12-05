/* 비행시간표 웹앱 — 오프라인 저장.
   저장해 둔 것을 먼저 보여 주고(비행기 모드에서도 열림), 뒤에서 새 것을 받아 바뀌었으면 화면에 알린다. */
const CACHE = 'timetable-v1';
const SHELL = ['./', 'index.html', 'app.css', 'app.js', 'manifest.webmanifest', 'data.enc',
  'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE)
    .then(c => Promise.all(SHELL.map(u => fetch(u, { cache: 'reload' }).then(r => { if (r.ok && !r.redirected) return c.put(new URL(u, self.registration.scope).href, r); }))))
    .then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

function same(a, b) {
  if (a.byteLength !== b.byteLength) return false;
  const x = new Uint8Array(a), y = new Uint8Array(b);
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
  return true;
}
async function refresh(key, cache, old) {
  try {
    const fresh = await fetch(key, { cache: 'no-cache' });
    if (!fresh.ok || fresh.redirected) return;
    const body = await fresh.clone().arrayBuffer();
    const changed = old ? !same(await old.arrayBuffer(), body) : false;
    await cache.put(key, fresh);
    if (changed) (await self.clients.matchAll()).forEach(c => c.postMessage({ type: 'updated' }));
  } catch (e) { /* 오프라인이면 그대로 둔다 */ }
}
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || !url.href.startsWith(self.registration.scope)) return;
  const key = url.origin + url.pathname;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(key);
    if (hit) { e.waitUntil(refresh(key, cache, hit.clone())); return hit; }
    e.waitUntil(refresh(key, cache, null));
    return fetch(req);
  })());
});
