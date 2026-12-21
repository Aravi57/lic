// Ask the server for newer files on every load, so a phone never mixes old and new ones.
// Unchanged files are still answered from the browser's saved copy.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(clients.claim()));
self.addEventListener('fetch', e => {
  const { request } = e;
  if (request.method !== 'GET' || new URL(request.url).origin !== location.origin) return;
  e.respondWith(fetch(request.url, { cache: 'no-cache' }).catch(() => fetch(request)));
});
