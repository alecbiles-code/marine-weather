// Network first for this site's own files, so updates show at once when online
// and the app still opens with no signal. Forecast and map requests to other
// origins are never answered from this cache; saved forecasts live in localStorage
// and are always labeled as saved copies.
const CACHE = 'marine-forecast-v1';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  // cache: 'no-cache' makes the network step real: plain fetch() would take the browser's HTTP
  // cache, where GitHub Pages lets every file sit for 10 minutes. After a deploy that served the
  // new index.html with the old app.js, and the Tides and hour-by-hour panels never filled.
  // Revalidating costs one 304 per unchanged file.
  e.respondWith(fetch(req, { cache: 'no-cache' }).then((res) => {
    // One copy per file: drop copies stamped with an older ?v= so the offline fallback below gets this one.
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.delete(req, { ignoreSearch: true }).then(() => c.put(req, copy))); }
    return res;
  }).catch(() => caches.match(req, { ignoreSearch: true }).then((hit) => hit || Response.error())));
});
