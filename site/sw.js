// PDF Studio Service Worker: caches the app shell and pinned open-source CDN libraries for offline use.
// User PDFs are opened locally in the browser and are never cached or sent anywhere.
const CACHE_NAME = 'pdf-studio-v1';
const CDN_HOSTS = new Set(['cdn.jsdelivr.net', 'unpkg.com']);

const PRECACHE_URLS = [
  './',
  './index.html',
  './app.js',
  './styles.css',
  './favicon.svg',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './fonts/Poppins-Bold.ttf',
  './fonts/Poppins-BoldItalic.ttf',
  './fonts/Poppins-Italic.ttf',
  './fonts/Poppins-Regular.ttf',
  './fonts/arimo-latin-400-italic.woff2',
  './fonts/arimo-latin-400-normal.woff2',
  './fonts/arimo-latin-700-italic.woff2',
  './fonts/arimo-latin-700-normal.woff2',
  './fonts/cousine-latin-400-italic.woff2',
  './fonts/cousine-latin-400-normal.woff2',
  './fonts/cousine-latin-700-italic.woff2',
  './fonts/cousine-latin-700-normal.woff2',
  './fonts/tinos-latin-400-italic.woff2',
  './fonts/tinos-latin-400-normal.woff2',
  './fonts/tinos-latin-700-italic.woff2',
  './fonts/tinos-latin-700-normal.woff2'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  if (CDN_HOSTS.has(url.hostname)) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        try {
          const response = await fetch(request);
          if (response && response.ok) {
            cache.put(request, response.clone());
          }
          return response;
        } catch {
          return new Response('Offline', { status: 503, statusText: 'Service Unavailable' });
        }
      })
    );
    return;
  }

  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(async () => {
          return (
            (await caches.match(request)) ||
            (await caches.match('./index.html')) ||
            new Response('Offline', { status: 503, statusText: 'Service Unavailable' })
          );
        })
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request).catch(() => new Response('Offline', { status: 503, statusText: 'Service Unavailable' }));
    })
  );
});
