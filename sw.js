const APP_VERSION = '20261127.1';
const CACHE_NAME = `sss-pwa-v${APP_VERSION}` + "-install1";
const STYLE_URL = `./css/style.css?v=${APP_VERSION}`;

const APP_SHELL = [
  './',
  './app.html',
  './index.html',
  './picks.html',
  './top-picks.html',
  './js/top-picks.js',
  './trade.html',
  './members.html',
  './settle.html',
  './admin.html',
  './corporate-actions.html',
  './fees.html',
  './mypage.html',
  './presentations.html',
  './schedule-calendar.html',
  './schedule-order.html',
  './offline.html',
  './manifest.webmanifest',
  './assets/icon-180.png',
  './assets/icon-512.png',
  './assets/icon.svg',
  STYLE_URL,
  './js/config.js',
  './js/db.js',
  './js/corporate-actions-service.js',
  './js/corporate-actions-page.js',
  './js/utils/corporate-actions.js',
  './js/fees-auto.js',
  './js/modal-pick.js',
  './js/modal-pres.js',
  './js/schedule-shared.js',
  './js/pwa.js',
  './js/services/price-service.js',
  './js/utils/presentation.js',
  './js/utils/portfolio.js',
  './js/utils/returns.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(["./offline.html","./assets/icon-180.png","./assets/icon-512.png"]))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((key) => key.startsWith("sss-pwa-v") && key !== CACHE_NAME).map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);

  if (request.method !== 'GET' || url.origin !== self.location.origin) return;

  if (!url.href.startsWith(self.registration.scope)) return;
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(() => caches.match('./offline.html'))
    );
    return;
  }

  if (!['style','script','image','font','manifest'].includes(request.destination)) return;
  if (url.search && !/^\?v=[a-z0-9.-]+$/i.test(url.search)) return;
  if (request.destination==='manifest'||request.destination==='script') {
    event.respondWith(fetch(request).then(response=>{
      if(response.ok){const copy=response.clone();caches.open(CACHE_NAME).then(cache=>cache.put(request,copy)).catch(()=>{});}
      return response;
    }).catch(()=>caches.match(request)));
    return;
  }
  event.respondWith(
    caches.match(request).then((cached) => {
      const network = fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => cached);

      return cached || network;
    })
  );
});
