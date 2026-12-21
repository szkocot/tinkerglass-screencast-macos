const prefix = 'tinkerglass-shell:' + self.registration.scope + ':';
const cacheName = prefix + '1';
const shell = ['./','./index.html','./styles.css','./app.mjs','./feed.mjs','./wire.mjs','./manifest.webmanifest','./icon-192.png','./icon-512.png']
  .map(path => new URL(path, self.registration.scope).href);
const navigation = new Set(shell.slice(0, 2).map(url => new URL(url).pathname));

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    await cache.addAll(shell.map(url => new Request(url, { cache: 'reload' })));
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith(prefix) && key !== cacheName).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request, url = new URL(request.url);
  // Never handle cross-origin requests, token-bearing requests, or the TCP bridge.
  if (request.method !== 'GET' || url.origin !== self.location.origin || request.headers.has('authorization')) return;
  const key = request.mode === 'navigate' && navigation.has(url.pathname) ? shell[0] : request.url;
  if (!shell.includes(key)) return;
  event.respondWith(caches.open(cacheName).then(cache => cache.match(key)).then(hit => hit || fetch(request)));
});
