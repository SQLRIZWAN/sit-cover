/* Sit Cover shell — network first, cache as an offline fallback.
   Never cache cross-origin calls (fonts, Firebase, Gemini).
   Bump CACHE whenever a release must invalidate old offline copies. */
var CACHE = 'sit-cover-v10';
var SHELL = [
  './',
  './index', './about', './privacy', './product', './profile', './myorders',
  './order', './report', './wamd',
  './index.html', './order.html', './product.html', './profile.html',
  './myorders.html', './privacy.html', './about.html', './report.html', './wamd.html',
  './css/style.css?v=10', './css/leaflet.css?v=10',
  './js/config.js?v=10', './js/core.js?v=10', './js/auth.js?v=10', './js/ai.js?v=10',
  './js/home.js?v=10', './js/order.js?v=10', './js/product.js?v=10',
  './js/profile.js?v=10', './js/myorders.js?v=10', './js/leaflet.js?v=10',
  './js/report.js?v=10', './js/wamd.js?v=10',
  './manifest.webmanifest',
  './assets/icon-192.png', './assets/icon-512.png', './assets/icon-maskable-512.png',
  './assets/shop-logo.webp', './assets/shop-banner.webp', './assets/logo.svg'
];

self.addEventListener('install', function (e) {
  e.waitUntil(
    caches.open(CACHE).then(function (c) {
      // Each entry separately: one missing file must not fail the install.
      return Promise.all(SHELL.map(function (u) {
        // Never cache an empty (0-byte) response — a bad deploy's empty
        // HTML in cache would pin a white screen on the customer.
        return fetch(u,{cache:'no-store'}).then(function (res) {
          if (res && res.ok && res.headers.get('content-length') !== '0') return c.put(u, res);
        }).catch(function () {});
      }));
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

function offlinePage(req) {
  // `product.html?id=x` must still open while offline — match without the query.
  return caches.match(req, { ignoreSearch: true }).then(function (m) {
    return m || caches.match('./index.html');
  });
}

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var url;
  try { url = new URL(req.url); } catch (err) { return; }
  if (url.origin !== self.location.origin) return;

  e.respondWith(
    fetch(req,{cache:'no-store'}).then(function (res) {
      if (res && res.ok && res.type === 'basic' && res.headers.get('content-length') !== '0') {
        var copy = res.clone();
        caches.open(CACHE).then(function (c) { c.put(req, copy); });
      }
      return res;
    }).catch(function () {
      if (req.mode === 'navigate') return offlinePage(req);
      return caches.match(req, { ignoreSearch: true }).then(function (m) {
        if (m) return m;
        return Promise.reject(new Error('offline and not cached'));
      });
    })
  );
});
