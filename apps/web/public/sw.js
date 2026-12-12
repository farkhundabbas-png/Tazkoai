// TAZKO Safe PWA Service Worker (v2)
// Caches static manifest/icon shell assets only; NEVER intercepts HTML pages, Next.js chunks, /api/, or /ws.
const CACHE_NAME = 'tazko-shell-v2';
const SHELL_URLS = ['/manifest.json', '/icons/icon.svg'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_URLS)).catch(() => {}));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))),
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  // Only handle explicitly cached shell assets so Next.js chunks & HTML always fetch fresh from network
  if (event.request.method !== 'GET' || !SHELL_URLS.includes(url.pathname)) {
    return;
  }
  event.respondWith(
    fetch(event.request).catch(async () => {
      const cached = await caches.match(event.request);
      return cached || new Response('', { status: 503, statusText: 'Offline' });
    }),
  );
});
