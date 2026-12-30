/* Service Worker — Corporate Legal & Compliance LMS (offline shell)
 * Strategi: network-first untuk semua GET same-origin; kalau jaringan gagal
 * (atau lambat), sajikan dari cache. Cache diisi otomatis dari respons sukses.
 * Firebase SDK & API (gstatic / googleapis) lintas-origin TIDAK disentuh.
 * Naikkan CACHE_VERSION kalau struktur cache berubah. */
const CACHE_VERSION = 'clms-shell-v1';
const CORE_ASSETS = [
  './',
  './index.html',
  './assets/styles.css',
  './assets/app.js',
  './assets/guide.js',
  './assets/cloud.js',
  './data/catalog.js',
  './units/registry.js',
  './manifest.webmanifest',
  './assets/icon-192.png',
  './assets/icon-512.png'
];
const NETWORK_TIMEOUT_MS = 6000;

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE_VERSION).then(function (cache) {
      return cache.addAll(CORE_ASSETS.map(function (url) { return new Request(url, { cache: 'reload' }); }));
    }).catch(function () { /* satu aset gagal tidak boleh membatalkan install */ })
      .then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== CACHE_VERSION; }).map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

function fetchWithTimeout(request) {
  return new Promise(function (resolve, reject) {
    let settled = false;
    const timer = setTimeout(function () {
      if (!settled) { settled = true; reject(new Error('timeout')); }
    }, NETWORK_TIMEOUT_MS);
    fetch(request).then(function (response) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(response);
    }).catch(function (err) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });
  });
}

function cachePut(request, response) {
  if (!response || response.status !== 200 || response.type !== 'basic') return;
  const copy = response.clone();
  caches.open(CACHE_VERSION).then(function (cache) { cache.put(request, copy); }).catch(function () {});
}

self.addEventListener('fetch', function (event) {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // biarkan Firebase & CDN lewat jaringan langsung

  if (request.mode === 'navigate') {
    event.respondWith(
      fetchWithTimeout(request).then(function (response) {
        cachePut(new Request('./index.html'), response);
        return response;
      }).catch(function () {
        return caches.match('./index.html').then(function (hit) {
          return hit || caches.match('./');
        });
      })
    );
    return;
  }

  event.respondWith(
    fetchWithTimeout(request).then(function (response) {
      cachePut(request, response);
      return response;
    }).catch(function () {
      return caches.match(request, { ignoreSearch: true }).then(function (hit) {
        return hit || new Response('', { status: 504, statusText: 'Offline' });
      });
    })
  );
});
