/* DepthFlow Production PWA Service Worker
 * Caches static shell assets ONLY.
 * STRICT RULE: NEVER caches /api/* auth/execution routes or live Binance/market feeds.
 */
const CACHE_NAME = 'depthflow-shell-v1';
const APP_SHELL_URLS = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/icons/favicon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL_URLS))
      .catch(() => undefined)
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

function shouldBypassCache(requestUrl) {
  const url = new URL(requestUrl);
  // 1. Always NetworkOnly for cross-origin live market / chart / news APIs
  if (url.origin !== self.location.origin) {
    return true;
  }
  // 2. Always NetworkOnly for authenticated backend & Binance Worker endpoints
  if (url.pathname.startsWith('/api/')) {
    return true;
  }
  return false;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  if (shouldBypassCache(request.url)) return;

  const url = new URL(request.url);

  // SPA navigation fallback to cached index.html when offline
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(async () => {
        const cached = await caches.match('/index.html');
        return cached || Response.error();
      })
    );
    return;
  }

  // Immutable hashed Vite bundles (/assets/*) or app icons -> Cache-first, then network
  if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/icons/')) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((response) => {
          if (response && response.status === 200 && response.type === 'basic') {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
          }
          return response;
        });
      })
    );
  }
});
