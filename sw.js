// Network first, so your updates show up; cached copy when offline.
const CACHE = 'compressor-v2';
const FILES = ['./', 'index.html', 'app.js', 'worker.js', 'manifest.json', 'icon.png', 'vendor/mediabunny.min.mjs'];
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES))));
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(
    fetch(e.request).then((res) => {
      if (res.ok) {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
      }
      return res;
    }).catch(() => caches.match(e.request)),
  );
});
