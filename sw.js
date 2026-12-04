// Offline-first service worker. Bump VERSION when you change app files.
const VERSION = 'ht-v3';
const ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/styles.css',
  './js/app.js',
  './js/logic.js',
  './js/foods.js',
  './js/ai.js',
  './js/gym.js',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Never cache API calls — only same-origin files and the esm.sh SDK module are handled here.
  if (url.origin !== location.origin && url.hostname !== 'esm.sh') return;

  // App files: stale-while-revalidate. CDN SDK module: cache-first once fetched.
  e.respondWith(
    caches.match(req, { ignoreSearch: url.origin === location.origin }).then((cached) => {
      const network = fetch(req).then((res) => {
        if (res.ok && (url.origin === location.origin || url.hostname === 'esm.sh')) {
          const copy = res.clone();
          caches.open(VERSION).then((c) => c.put(req, copy));
        }
        return res;
      }).catch(() => cached || (req.mode === 'navigate' ? caches.match('./index.html') : undefined));
      return cached || network;
    })
  );
});
