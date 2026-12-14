/* Pintu NYC service worker: the app shell works offline.
 *
 * - Precache the shell (SHELL) under a versioned cache. scripts/build-dist.cjs
 *   rewrites VERSION (git short sha or timestamp) and SHELL (from the files on
 *   disk) in dist/sw.js, so every deploy installs a new worker and drops the
 *   old cache. The values below are the dev fallback for serving the repo.
 * - index.html, js/*, css/*: network-first (3.5 s), cached copy when offline, so a
 *   deploy shows up on the very next load and old code never meets new assets.
 * - Other same-origin files (vendor, data, icons): stale-while-revalidate.
 * - data/places/*, data/fun/*: network-first, cached copy when offline.
 * - img/p/* (mirrored place photos): left to the browser's HTTP cache.
 * - /r/CODE navigations: network first (api/r.js), cached app shell when offline.
 * - api/*, non-GET and cross-origin requests (tiles, Supabase, fonts, photos):
 *   never touched, never cached.
 * - When a new version activates over an old one, every open page gets
 *   {type: 'pintu-sw-updated'} and js/sw-register.js offers a reload.
 */
const VERSION = 'dev';
const SHELL = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css',
  'js/app.js', 'js/art.js', 'js/config.js', 'js/hours.js', 'js/places.js', 'js/plan.js',
  'js/split.js', 'js/store.js', 'js/subway.js', 'js/sw-register.js',
  'vendor/591.supabase.js', 'vendor/supabase.js', 'vendor/leaflet/leaflet.css', 'vendor/leaflet/leaflet.js',
  'vendor/leaflet/images/layers-2x.png', 'vendor/leaflet/images/layers.png',
  'vendor/leaflet/images/marker-icon-2x.png', 'vendor/leaflet/images/marker-icon.png',
  'vendor/leaflet/images/marker-shadow.png',
  'img/favicon-32.png', 'img/favicon.svg', 'img/icon.svg', 'img/promo-thumb.jpg',
  'data/subway.json', 'data/meta.json', 'data/chains.json', 'data/venues.json',
];
const SHELL_CACHE = 'pintu-shell-' + VERSION;
const DATA_CACHE = 'pintu-data';   // places/fun JSON; survives deploys, refreshed whenever online

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE);
    // cache: 'reload' skips the HTTP cache so a deploy never precaches yesterday's files.
    await cache.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const old = (await caches.keys()).filter((k) => k.startsWith('pintu-shell-') && k !== SHELL_CACHE);
    await Promise.all(old.map((k) => caches.delete(k)));
    await self.clients.claim();
    if (old.length) {   // an update, not the first install
      for (const c of await self.clients.matchAll({ type: 'window' })) c.postMessage({ type: 'pintu-sw-updated', version: VERSION });
    }
  })());
});

const scopePath = new URL(self.registration.scope).pathname;   // '/' in production

async function networkFirst(req) {
  const cache = await caches.open(DATA_CACHE);
  try {
    const res = await fetch(req);
    if (res.ok) cache.put(req, res.clone()).catch(() => {});
    return res;
  } catch (e) {
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    throw e;
  }
}

async function networkFirstShell(req, key) {
  const cache = await caches.open(SHELL_CACHE);
  try {
    const res = await Promise.race([
      fetch(req),
      new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 3500)),
    ]);
    if (res.ok && res.type === 'basic') cache.put(key, res.clone()).catch(() => {});
    return res;
  } catch (e) {
    const hit = await cache.match(key, { ignoreSearch: true });
    if (hit) return hit;
    return fetch(req);
  }
}

async function staleWhileRevalidate(event, req, key) {
  const cache = await caches.open(SHELL_CACHE);
  const hit = await cache.match(key, { ignoreSearch: true });
  const fresh = fetch(req).then((res) => {
    if (res.ok && res.type === 'basic') return cache.put(key, res.clone()).then(() => res);
    return res;
  });
  if (hit) {
    event.waitUntil(fresh.catch(() => {}));
    return hit;
  }
  return fresh;
}

// Never stored under 'index.html': the function's room page would replace the app shell in the cache.
async function roomNavigation(req) {
  try {
    return await fetch(req);
  } catch (e) {
    const hit = await (await caches.open(SHELL_CACHE)).match('index.html', { ignoreSearch: true });
    if (hit) return hit;
    throw e;
  }
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;           // tiles, Supabase, fonts, photos
  const path = url.pathname.startsWith(scopePath) ? url.pathname.slice(scopePath.length) : url.pathname;
  if (path.startsWith('api/')) return;                        // never cache the API
  if (path.startsWith('img/p/')) return;                      // thumbnails: HTTP cache only, never the precache / shell cache
  if (path.endsWith('.mp4')) return;                          // video: Safari needs the network's range responses
  if (path.startsWith('data/places/') || path.startsWith('data/fun/')) {
    event.respondWith(networkFirst(req));
    return;
  }
  if (req.mode === 'navigate' && path.startsWith('r/')) {
    // Room links (/r/CODE): always the network, so api/r.js adds the room's preview tags.
    // Offline, the cached app shell opens the room from the URL.
    event.respondWith(roomNavigation(req));
    return;
  }
  if (req.mode === 'navigate') {
    // Every route is a hash on index.html; other pages (robots.txt, ...) go to the network.
    if (path !== '' && path !== 'index.html') return;
    event.respondWith(networkFirstShell(req, 'index.html'));
    return;
  }
  if (path.startsWith('js/') || path.startsWith('css/')) {
    event.respondWith(networkFirstShell(req, req));
    return;
  }
  event.respondWith(staleWhileRevalidate(event, req, req));
});
