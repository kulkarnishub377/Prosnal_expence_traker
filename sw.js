/* ==========================================================================
   Offline Service Worker — Network-First App Shell with Offline Cache Fallback
   ========================================================================== */

const CACHE_NAME = 'personal-ledger-v1.5.1';

const CORE_ASSETS = [
  './',
  './index.html',
  './guide.html',
  './404.html',
  './500.html',
  './manifest.webmanifest',
  './assets/icon.svg',
  './assets/icon-192.png',
  './assets/icon-512.png',
  './assets/icon-maskable-512.png',
  './assets/apple-touch-icon.png',
  './assets/favicon-32.png',
  './assets/fonts/bricolage-grotesque-latin-wght-normal.woff2',
  './assets/fonts/bricolage-grotesque-latin-ext-wght-normal.woff2',
  './assets/fonts/figtree-latin-wght-normal.woff2',
  './assets/fonts/figtree-latin-ext-wght-normal.woff2',
  './css/tokens.css',
  './css/layout.css',
  './css/components.css',
  './js/namespace.js',
  './js/calc.js',
  './js/storage.js',
  './js/backup.js',
  './js/charts.js',
  './js/seed.js',
  './js/state.js',
  './js/views/overview.js',
  './js/views/ledger.js',
  './js/views/budgets.js',
  './js/views/accounts.js',
  './js/views/recurring.js',
  './js/views/goals.js',
  './js/views/reports.js',
  './js/views/settings.js',
  './js/palette.js',
  './js/app.js'
];

const OPTIONAL_ASSETS = [];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await Promise.all(
        CORE_ASSETS.map(async (url) => {
          const req = new Request(url, { cache: 'reload' });
          const res = await fetch(req);
          if (res.ok) await cache.put(url, res);
        })
      );
      for (const optUrl of OPTIONAL_ASSETS) {
        try {
          const res = await fetch(optUrl, { cache: 'reload' });
          if (res.ok) await cache.put(optUrl, res);
        } catch (_) {
          // Optional icon may not exist in all setups
        }
      }
    }).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Network-first so updates load immediately when online, with the offline
  // cache as the fallback. `cache: 'no-cache'` makes the browser revalidate with
  // the server on every request (cheap 304 when unchanged). Without it, hosts such
  // as GitHub Pages let stylesheets and scripts sit in the browser's HTTP cache
  // for ~10 minutes, so a fresh index.html could load with stale CSS/JS.
  event.respondWith(
    fetch(req, { cache: 'no-cache' })
      .then((netRes) => {
        if (netRes && netRes.ok && netRes.status === 200) {
          const copy = netRes.clone();
          // waitUntil keeps the worker alive until the cache write finishes.
          event.waitUntil(
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {})
          );
        }
        return netRes;
      })
      .catch(async () => {
        const cached = await caches.match(req);
        if (cached) return cached;
        if (req.mode === 'navigate') {
          return (await caches.match('./index.html')) || (await caches.match('./'));
        }
        return new Response('Offline', { status: 503, statusText: 'Offline' });
      })
  );
});
