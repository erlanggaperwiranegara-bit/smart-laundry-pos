const CACHE_NAME = 'smart-laundry-pos-v5';
const OFFLINE_URL = '/offline.html';
const IS_LOCAL_DEV =
  self.location.hostname === 'localhost' || self.location.hostname === '127.0.0.1';

// Only pre-cache static offline shell & icons — NEVER cache '/' or HTML/JS bundles
// so new deployments are always picked up immediately without requiring Ctrl+Shift+R.
const urlsToCache = [
  '/offline.html',
  '/manifest.json',
  '/favicon.ico',
  '/favicon-192.png',
  '/favicon-512.png',
  '/placeholder.svg',
];

self.addEventListener('install', (event) => {
  if (IS_LOCAL_DEV) {
    event.waitUntil(self.skipWaiting());
    return;
  }
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(urlsToCache))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((cacheNames) =>
        Promise.all(
          cacheNames.map((cacheName) => {
            if (IS_LOCAL_DEV || cacheName !== CACHE_NAME) {
              return caches.delete(cacheName);
            }
            return Promise.resolve(false);
          })
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // Never intercept localhost dev, APIs, Supabase, or Vite dev paths
  if (
    IS_LOCAL_DEV ||
    url.origin !== self.location.origin ||
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/src/') ||
    url.pathname.startsWith('/node_modules/') ||
    url.pathname.startsWith('/@') ||
    url.pathname === '/sw.js'
  ) {
    return;
  }

  // Always network-first (no-store) for HTML navigations so latest index.html & JS hashes load immediately
  if (req.mode === 'navigate' || req.destination === 'document') {
    event.respondWith(
      fetch(new Request(req, { cache: 'no-store' })).catch(() =>
        caches.open(CACHE_NAME).then((cache) => cache.match(OFFLINE_URL))
      )
    );
    return;
  }

  // Static images/icons/manifest can use cache-with-network-fallback; hashed JS/CSS go straight to network/HTTP cache
  if (
    req.destination === 'image' ||
    url.pathname === '/manifest.json' ||
    url.pathname === '/offline.html'
  ) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req)
          .then((response) => {
            if (response && response.status === 200 && response.type === 'basic') {
              const clone = response.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
            }
            return response;
          })
          .catch(() => {
            if (req.destination === 'image') {
              return caches.match('/placeholder.svg');
            }
            return new Response('', { status: 503 });
          });
      })
    );
  }
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});
