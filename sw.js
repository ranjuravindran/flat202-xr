// Offline copy for the flat: the page and its code come from the network when there is one; the model and the
// three.js library are cached on first use, so the headset still opens the viewer with weak or no Wi-Fi.
const CACHE = 'f202-xr-v6';
self.addEventListener('install', (e) => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const lasting = url.hostname === 'cdn.jsdelivr.net' || /\/model\/.+\.(glb|json|jpg)$/.test(url.pathname) && url.search.includes('v=');
  if (lasting) {   // versioned: cache first
    e.respondWith(caches.open(CACHE).then(async (c) => (await c.match(req)) || fetch(req).then((r) => { if (r.ok) c.put(req, r.clone()); return r; })));
  } else if (url.origin === location.origin) {   // page, app.js, meta.json: network first, cache as fallback
    e.respondWith(fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' }).then((r) => { if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); } return r; }).catch(() => caches.match(req, { ignoreSearch: true })));   // re-check with the server every time
  }
});
