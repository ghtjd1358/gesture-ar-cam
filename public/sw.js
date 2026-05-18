// SELF-DESTRUCT MODE.
// We hit a state where prior SW versions are stuck in users' browsers and
// serving stale bundles. This SW unregisters itself + deletes every cache +
// hard-reloads the page on first activation. Once it's run, no SW remains —
// the page becomes a plain static site that always fetches fresh from CDN.
//
// We can re-introduce a real SW later (after caching strategy is settled).

self.addEventListener('install', (event) => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      try {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      } catch (_) { /* ignore */ }
      try {
        await self.registration.unregister();
      } catch (_) { /* ignore */ }
      try {
        const clients = await self.clients.matchAll({ type: 'window' });
        clients.forEach((client) => {
          if ('navigate' in client) client.navigate(client.url);
        });
      } catch (_) { /* ignore */ }
    })()
  );
});

// No fetch handler — we want the browser to bypass us entirely.
