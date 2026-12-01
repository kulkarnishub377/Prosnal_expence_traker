/* ==========================================================================
   Offline Service Worker — Cache-First App Shell for Reliable Offline Usage
   ========================================================================== */

const CACHE_NAME = 'personal-ledger-v1.0.3';

const CORE_ASSETS = [
  './',
  './index.html',
  './guide.html',
  './manifest.webmanifest',
  './assets/icon.svg',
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
  './js/app.js'
];

const OPTIONAL_ASSETS = [];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await cache.addAll(CORE_ASSETS);
      for (const optUrl of OPTIONAL_ASSETS) {
        try {
          const res = await fetch(optUrl, { cache: 'no-cache' });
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

  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) {
        // Stale-while-revalidate quietly when online
        fetch(req)
          .then((netRes) => {
            if (netRes && netRes.ok) {
              caches.open(CACHE_NAME).then((cache) => cache.put(req, netRes.clone()));
            }
          })
          .catch(() => {});
        return cached;
      }

      return fetch(req)
        .then((netRes) => {
          if (netRes && netRes.ok) {
            const copy = netRes.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
          }
          return netRes;
        })
        .catch(() => {
          if (req.mode === 'navigate') {
            return caches.match('./index.html');
          }
          return new Response('Offline', { status: 503, statusText: 'Offline' });
        });
    })
  );
});
