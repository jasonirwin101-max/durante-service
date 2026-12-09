// Durante tech app: keep the app on the phone so it opens with no signal
// (12/9/2026). Only this site's own files are kept; the API is never cached
// here (the app keeps its own copy of the last loaded jobs).
const CACHE = 'durante-tech-v2';
const SHELL = ['/', '/index.html', '/favicon.png', '/durante-logo.png', '/apple-touch-icon.png'];

// Also keep the built files the page uses (their names change with each build).
async function keepShell() {
  const c = await caches.open(CACHE);
  await c.addAll(SHELL);
  const html = await (await fetch('/index.html', { cache: 'no-store' })).text();
  const files = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]);
  await c.addAll(files);
}
self.addEventListener('install', (e) => {
  e.waitUntil(keepShell().then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  if (req.mode === 'navigate') {
    // Newest page when online (picks up updates), saved copy when offline.
    e.respondWith(fetch(req).then((res) => {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put('/index.html', copy));
      return res;
    }).catch(() => caches.match('/index.html')));
    return;
  }
  // Built files have unique names: saved copy first, else fetch and keep.
  e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
    return res;
  })));
});
