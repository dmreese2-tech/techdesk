/* Tech Desk service worker.
 *
 * Does exactly two things: lets the app open with no signal, and nothing else.
 * It never touches the network calls the app makes to Supabase (different
 * origin, and caching an API response here would serve someone stale
 * schedules or, worse, someone else's data), and it only handles GET requests
 * under its own scope.
 *
 *  - Page loads: network first, falling back to the last copy of the page.
 *    Network first means a deploy is picked up the next time the phone has
 *    signal; the fallback means a dead-zone basement still opens the app.
 *  - /assets/*: the build gives these content-hashed names, so a cached copy
 *    can never be the wrong one. Cache first.
 *  - Everything else in scope (icons, manifest): serve the copy, refresh it in
 *    the background.
 *
 * Bump VERSION to drop every cache.
 */
const VERSION = 'v1';
const SHELL = `td-shell-${VERSION}`;
const ASSETS = `td-assets-${VERSION}`;
const MAX_ASSETS = 80;
const SCOPE = self.registration.scope; // e.g. https://apps.upstage.systems/techdesk/

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL)
      .then((c) => c.addAll([SCOPE, SCOPE + 'manifest.webmanifest', SCOPE + 'brand/icon-192.png']))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== SHELL && k !== ASSETS).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

async function trim(cacheName, max) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - max; i++) await cache.delete(keys[i]);
}

function networkFirst(request, timeoutMs) {
  return new Promise((resolve) => {
    let settled = false;
    const fallback = () => caches.match(SCOPE).then((hit) => hit || Response.error());
    const timer = setTimeout(() => {
      if (!settled) fallback().then((r) => { if (!settled) { settled = true; resolve(r); } });
    }, timeoutMs);
    fetch(request)
      .then((res) => {
        clearTimeout(timer);
        if (res.ok) {
          const copy = res.clone();
          caches.open(SHELL).then((c) => c.put(SCOPE, copy));
        }
        if (!settled) { settled = true; resolve(res); }
      })
      .catch(() => {
        clearTimeout(timer);
        if (!settled) fallback().then((r) => { settled = true; resolve(r); });
      });
  });
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || !req.url.startsWith(SCOPE)) return;

  if (req.mode === 'navigate') {
    event.respondWith(networkFirst(req, 4000));
    return;
  }

  if (url.pathname.startsWith(new URL(SCOPE).pathname + 'assets/')) {
    event.respondWith(
      caches.open(ASSETS).then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok) { cache.put(req, res.clone()); trim(ASSETS, MAX_ASSETS); }
        return res;
      })
    );
    return;
  }

  event.respondWith(
    caches.open(SHELL).then(async (cache) => {
      const hit = await cache.match(req);
      const refresh = fetch(req).then((res) => { if (res.ok) cache.put(req, res.clone()); return res; }).catch(() => hit);
      return hit || refresh;
    })
  );
});
