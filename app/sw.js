// Vanilla Service Worker — cache-first for static assets ONLY.
// Critical: do NOT intercept blob:, mediastream:, data:, or non-GET requests.
// Camera streams and recorded Blob downloads MUST bypass the SW.

const CACHE = 'naruto-ar-v4';
const STATIC_ASSETS = [
  './',
  'index.html',
  'main.js',
  'install.js',
  'styles.css',
  'manifest.webmanifest',
  'icon-192.svg',
  'icon-512.svg',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) =>
      cache.addAll(STATIC_ASSETS).catch((e) => {
        console.warn('precache failed', e);
      })
    )
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  let url;
  try { url = new URL(req.url); } catch { return; }

  // Hard guards — bypass for anything that could touch media or Blob flow.
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
  if (req.method !== 'GET') return;
  if (req.headers.has('range')) return;

  // Static-only allowlist by extension or root document.
  const path = url.pathname;
  const isStatic = /\.(js|mjs|css|html|png|jpe?g|svg|webmanifest|ico|woff2?)$/i.test(path) || path === '/' || path.endsWith('/');
  if (!isStatic) return;

  // Same-origin only — never cache MediaPipe CDN, etc. (let browser handle).
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    caches.match(req).then((hit) => {
      if (hit) return hit;
      return fetch(req).then((res) => {
        if (res && res.status === 200 && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      }).catch(() => caches.match('index.html'));
    })
  );
});
