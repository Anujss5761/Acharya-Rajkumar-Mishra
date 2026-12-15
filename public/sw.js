// Service worker: makes the site installable as an app and shows a friendly page when offline.
// Pages are always loaded fresh from the network (bookings and payments must never be stale);
// only the design files are cached.
const VERSION = "arm-v2";
const STATIC = ["/offline.html", "/css/site.css", "/js/main.js", "/icons/icon-192.png", "/images/logo.jpeg"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(STATIC)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // Razorpay, fonts etc. go straight to the network

  // Pages: network first, offline page if there is no connection.
  if (req.mode === "navigate") {
    e.respondWith(fetch(req).catch(() => caches.match("/offline.html")));
    return;
  }

  // Design files: always try the network first so a new design shows immediately;
  // fall back to the saved copy only when offline.
  if (/^\/(css|js|icons|images)\//.test(url.pathname)) {
    e.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(VERSION).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() => caches.match(req, { ignoreSearch: true }))
    );
  }
});
