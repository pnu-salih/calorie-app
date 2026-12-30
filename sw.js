// Caches app files only. Food data lives in IndexedDB, which this file never touches.
const CACHE = 'app-v1';
const SHELL = ['./','index.html','style.css','manifest.webmanifest','firebase-config.js','js/app.js','js/core.js','js/db.js','js/ai.js','js/sync.js',
  'data/usda.json','vendor/zxing.min.js','icons/icon-192.png','icons/icon-512.png'];
const FIXED = /\/(data|vendor|icons)\//;
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'no-cache' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('app-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith(FIXED.test(u.pathname) ? cached(e.request).then(r => r || fetch(e.request)) : fresh(e));
});
const cached = req => caches.match(req, { ignoreSearch: true });
// Newest code when online; the saved copy when offline or slow.
async function fresh(e) {
  const net = fetch(e.request, { cache: 'no-cache' }).then(async r => { if (r.ok) await (await caches.open(CACHE)).put(e.request, r.clone()); return r; });
  e.waitUntil(net.catch(() => {}));
  const slow = new Promise(r => setTimeout(r, 3000));
  try { const r = await Promise.race([net, slow]); if (r) return r; } catch {}
  return (await cached(e.request)) || net;
}
