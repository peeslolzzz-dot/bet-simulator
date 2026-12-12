// Offline support for the installed app: the app itself is cached (it works without a
// connection: predictions, history and statistics live on the device); match data is always
// fetched fresh when there is a connection and falls back to the last copy when there is not.
const CACHE = 'pitchwise-v3';
const SCOPE = new URL(self.registration.scope).pathname;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(['./', './index.html', './manifest.webmanifest', './icon.svg', './icon-192.png'])).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// a tap on a notification opens the app (or brings it to the front)
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      const app = list.find((c) => new URL(c.url).pathname === SCOPE || new URL(c.url).pathname === SCOPE + 'index.html');
      return app ? app.focus() : self.clients.openWindow(SCOPE + '#active');
    }),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return; // live scores and other sites: straight to the network
  // built files have a content hash in their name: cache first
  if (url.pathname.includes('/assets/')) {
    e.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            if (res.ok) caches.open(CACHE).then((c) => c.put(req, res.clone()));
            return res;
          }),
      ),
    );
    return;
  }
  // the prediction pages and guides are plain web pages: no offline copy
  const app = req.mode === 'navigate' && (url.pathname === SCOPE || url.pathname === SCOPE + 'index.html');
  if (req.mode === 'navigate' && !app) return;
  // the app and match data: network first, the cached copy when offline
  // the page itself is always checked with the server, so it never points at app files that an
  // update has removed
  e.respondWith(
    (req.mode === 'navigate' ? fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' }) : fetch(req))
      .then((res) => {
        if (res.ok && (req.mode === 'navigate' || url.pathname.endsWith('.json') || url.pathname.endsWith('.webmanifest'))) {
          const copy = res.clone();
          const key = req.mode === 'navigate' ? './index.html' : url.pathname;
          caches.open(CACHE).then((c) => c.put(key, copy));
        }
        return res;
      })
      .catch(() => caches.match(req.mode === 'navigate' ? './index.html' : url.pathname).then((hit) => hit || caches.match(req)).then((hit) => hit || Response.error())),
  );
});
