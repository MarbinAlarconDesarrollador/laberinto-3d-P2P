const CACHE_NAME = 'astray-arena-v1';
const APP_SHELL = [
  './', './index.html', './manifest.webmanifest', './css/main.css',
  './js/prng.js', './js/audio.js', './js/maze-infinite.js', './js/peer-net.js',
  './js/game-engine.js', './js/admin-dashboard.js', './js/ui.js', './js/pwa.js',
  './assets/aistudio/Box2dWeb.min_161c2409.js', './assets/aistudio/Three_893df945.js',
  './assets/aistudio/brick_15c52269.png', './assets/aistudio/concrete_acbd25ec.png',
  './assets/aistudio/ball_15a2d7c2.png', './icono/icon-144.png', './icono/icon-192.png', './icono/icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(
    keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
  )));
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const requestUrl = new URL(event.request.url);
  if (requestUrl.origin !== self.location.origin) return;
  if (event.request.mode === 'navigate') {
    event.respondWith(fetch(event.request).catch(() => caches.match('./index.html')));
    return;
  }
  event.respondWith(caches.match(event.request).then((cached) => cached || fetch(event.request)));
});
