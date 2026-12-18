const CACHE_NAME = 'tubeplus-shell-v3';
const SHELL_ASSETS = [
  '/',
  '/index.html',
  '/offline.html',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      await Promise.all(SHELL_ASSETS.map((url) => cache.add(url).catch(() => {})));
      try {
        const htmlRes = await fetch('/index.html', { cache: 'no-store' });
        if (htmlRes.ok) {
          await cache.put('/index.html', htmlRes.clone());
          const html = await htmlRes.text();
          const matches = html.match(/\/assets\/[A-Za-z0-9_.-]+\.(?:js|css)/g) || [];
          const uniqueAssets = Array.from(new Set(matches));
          await Promise.all(uniqueAssets.map((assetUrl) => cache.add(assetUrl).catch(() => {})));
        }
      } catch {
        // Ignore offline install fetch errors
      }
      await self.skipWaiting();
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  // Never cache cross-origin assets, YouTube streams, or any API endpoints/user data
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api')) return;

  // Navigation requests: network first, falling back to cached SPA shell (/index.html) so Downloads/History work offline
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(async () => {
        const cache = await caches.open(CACHE_NAME);
        return (await cache.match('/index.html')) || (await cache.match('/')) || (await cache.match('/offline.html')) || Response.error();
      })
    );
    return;
  }

  // Only cache immutable static frontend assets (/assets/*, /icons/*, manifest)
  const isStaticShell =
    url.pathname.startsWith('/assets/') ||
    url.pathname.startsWith('/icons/') ||
    url.pathname === '/manifest.webmanifest' ||
    url.pathname === '/offline.html';

  if (!isStaticShell) return;

  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((response) => {
        if (response && response.status === 200 && response.type === 'basic') {
          const clone = response.clone();
          void caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
        }
        return response;
      });
    })
  );
});
