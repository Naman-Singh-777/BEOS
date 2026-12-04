/* Twinergy service worker: keeps the app working offline. Bump VERSION when files change. */
const VERSION = 'twinergy-v17';
const CORE = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css',
  'js/icons.js', 'js/config.js', 'js/engine.js', 'js/model.js', 'js/store.js', 'js/compute.js', 'js/worker.js', 'js/api.js',
  'js/views.js', 'js/student.js', 'js/floors.js', 'js/boot.js', 'js/wifi.js', 'js/offenders.js', 'js/synth.js', 'js/energy.js', 'js/app.js', 'vendor/xlsx.mini.min.js',
  'fonts/roboto-latin-400-normal.woff2', 'fonts/roboto-latin-500-normal.woff2', 'fonts/roboto-latin-700-normal.woff2',
  'assets/bg.jpg', 'assets/hostel_floor_layout_sharp.png', 'assets/logo.png', 'assets/icons/icon-192.png', 'assets/icons/icon-512.png', 'assets/icons/apple-touch-icon.png',
  'sample-data/sample_rssi.xlsx', 'sample-data/hostelA_May2026_block_bill_detail.csv', 'models/model.json',
];
self.addEventListener('install', e => { e.waitUntil(caches.open(VERSION).then(c => Promise.all(CORE.map(u => c.add(new Request(u, { cache: 'reload' }))))).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin || url.pathname.includes('/api/')) return;      // the API (sign-in state, floor map) is never cached       // live feeds and other origins go straight to the network
  const fresh = true;                                                      // every same-origin file is network first, so a new deploy shows up on the next load
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    if (fresh) {                                                             // network first so a new model or page shows up, cache as fallback
      try { const r = await fetch(req, { cache: 'no-cache' }); if (r.ok) cache.put(req, r.clone()); return r; }
      catch (err) { return (await cache.match(req, { ignoreSearch: true })) || (await cache.match('index.html')) || Response.error(); }
    }
    const hit = await cache.match(req, { ignoreSearch: true });              // everything else: cache first, refresh in the background
    const net = fetch(req, { cache: 'no-cache' }).then(r => { if (r.ok) cache.put(req, r.clone()); return r; }).catch(() => null);
    return hit || (await net) || Response.error();
  })());
});
