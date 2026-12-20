// Only cache the public map shell and versioned application assets. Never cache an
// API response, a private media file or a navigation URL containing a save ID.
const name = 'saveful.offline-map.v1';
const route = '/offline-map';
const asset = url => url.origin === self.location.origin &&
  (/^\/_expo\/static\/.*\.(js|css)$/.test(url.pathname) ||
   /^\/assets\/.*\.(ttf|woff2?|png)$/.test(url.pathname));
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('message', event => {
  if (event.data?.type !== 'saveful-warm') return;
  event.waitUntil((async () => {
    const cache = await caches.open(name);
    const files = [...new Set(event.data.files)].filter(x => asset(new URL(x)));
    const shell = await fetch(route, { cache: 'no-store' });
    if (!shell.ok) return;
    await Promise.all(files.map(async x => { if (!await cache.match(x)) await cache.add(x); }));
    await cache.put(route, shell);
    event.source?.postMessage('saveful-map-ready');
  })().catch(() => {}));
});
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (event.request.mode === 'navigate' && url.pathname === route) {
    event.respondWith(fetch(event.request).catch(async () => (await caches.open(name)).match(route)));
  } else if (asset(url)) {
    event.respondWith((async () => {
      const cache = await caches.open(name);
      // Same-origin hashed assets are identical for font CORS and cache-warming requests.
      const hit = await cache.match(event.request, { ignoreVary: true });
      if (hit) return hit;
      const res = await fetch(event.request);
      if (res.ok) await cache.put(event.request, res.clone());
      return res;
    })());
  }
});
