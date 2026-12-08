/* Optional lightweight Service Worker for The Study Vault.
   Caches ONLY the central library shell automatically.
   Subject journals (~5–8 MB each) are NEVER auto-cached; they are cached ONLY on user click. */
const SHELL_CACHE = 'study-vault-shell-v15';
const SHELL_ASSETS = [
  './',
  './index.html',
  './subjects.json',
  './manifest.webmanifest',
  './assets/css/library.css',
  './assets/css/responsive.css',
  './assets/css/studyvault-hw-fonts.css',
  './assets/css/studyvault-settings.css',
  './assets/css/studyvault-forest.css',
  './assets/css/studyvault-book.css',
  './assets/js/progress.js',
  './assets/js/subjects.js',
  './assets/js/library.js',
  './assets/js/vault-bridge.js',
  './assets/js/studyvault-settings.js',
  './assets/js/studyvault-settings-ui.js',
  './assets/js/studyvault-forest.js',
  './assets/js/studyvault-book.js',
  './assets/js/studyvault-adapter.js',
  './assets/images/forest/sanctuary.jpg',
  './assets/images/forest/canopy.jpg',
  './assets/audio/white-noise-excerpt.m4a',
  './assets/icons/vault-icon.svg'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) => cache.addAll(SHELL_ASSETS)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('study-vault-shell-') && k !== SHELL_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const reqUrl = new URL(event.request.url);
  if (reqUrl.origin !== self.location.origin) return;

  event.respondWith(
    caches.match(event.request).then((cached) => {
      if (cached) return cached;
      return fetch(event.request);
    })
  );
});
