// Service worker : l'app marche hors ligne et se met à jour à la prochaine ouverture.
const VERSION = 'v5';
const SHELL = `shell-${VERSION}`;
const RUNTIME = 'runtime-v1';
// Gros fichiers (bibliothèque, modèle) : cache séparé, gardé d'une version de l'app à l'autre.
// Changer BIG seulement si l'un de ces fichiers change.
const BIG = 'big-v1';
const FILES = ['./', 'index.html', 'style.css', 'js/app.js', 'js/vision.js', 'js/detect-core.js', 'js/db.js',
  'catalogue.json', 'embeddings.bin', 'manifest.webmanifest', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png'];
const BIG_FILES = ['lib/ort.wasm.min.js', 'lib/ort-wasm-simd-threaded.mjs', 'lib/ort-wasm-simd-threaded.wasm', 'model/dinov2-small.onnx'];
// Gros fichiers qui ne changent pas (bibliothèque, modèle) : servis depuis le cache sans revérifier.
const IMMUTABLE = /\/(lib|model)\//;
// Photos du catalogue (site de la BCE), mises en cache après le premier chargement.
const RUNTIME_HOSTS = ['www.ecb.europa.eu', 'ecb.europa.eu'];

self.addEventListener('install', e => {
  e.waitUntil(Promise.all([
    caches.open(SHELL).then(c => c.addAll(FILES)),
    caches.open(BIG).then(async c => { for (const f of BIG_FILES) if (!(await c.match(f))) await c.add(f); }),
  ]).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => (k.startsWith('shell-') && k !== SHELL) || (k.startsWith('big-') && k !== BIG)).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === location.origin && IMMUTABLE.test(url.pathname)) {
    e.respondWith(caches.match(req, { ignoreSearch: true }).then(hit => hit || fetch(req).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(BIG).then(c => c.put(req, copy)); }
      return res;
    })));
  } else if (url.origin === location.origin) {
    // Réseau d'abord (pour recevoir les mises à jour), cache si hors ligne.
    e.respondWith(fetch(req).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(SHELL).then(c => c.put(req, copy)); }
      return res;
    }).catch(() => caches.match(req, { ignoreSearch: true })));
  } else if (RUNTIME_HOSTS.some(h => url.hostname === h || url.hostname.endsWith('.' + h))) {
    // Cache d'abord : ces fichiers ne changent pas.
    e.respondWith(caches.open(RUNTIME).then(async c => {
      const hit = await c.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok || res.type === 'opaque') c.put(req, res.clone());
      return res;
    }));
  }
});
