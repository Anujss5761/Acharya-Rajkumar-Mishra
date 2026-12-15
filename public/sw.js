// Service worker: makes the site installable as an app and shows a friendly page when offline.
// Pages are always loaded fresh from the network (bookings and payments must never be stale);
// only the design files are cached.
const VERSION = "arm-v3";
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

// ---------- App notifications (web push) ----------
self.addEventListener("push", (e) => {
  let d = {};
  try {
    d = e.data ? e.data.json() : {};
  } catch (err) {
    d = { title: "Acharya Rajkumar Mishra", body: e.data ? e.data.text() : "" };
  }
  const title = d.title || "Acharya Rajkumar Mishra";
  const opts = {
    body: d.body || "",
    icon: d.icon || "/icons/icon-192.png",
    badge: d.badge || "/icons/favicon-48.png",
    tag: d.tag || undefined,
    renotify: Boolean(d.tag),
    requireInteraction: Boolean(d.requireInteraction),
    vibrate: d.kind === "call" ? [500, 250, 500, 250, 500, 250, 500] : [200, 100, 200],
    data: { url: d.url || "/", kind: d.kind || "" },
    actions: d.kind === "call" ? [{ action: "open", title: "Answer" }] : []
  };
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((wins) => {
      // A chat message for a page the person is looking at right now is already on screen.
      const looking = wins.some((w) => w.visibilityState === "visible" && w.focused && new URL(w.url).pathname === new URL(opts.data.url, self.location.origin).pathname);
      if (d.kind === "message" && looking) return;
      return self.registration.showNotification(title, opts);
    })
  );
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || "/", self.location.origin).href;
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((wins) => {
      const same = wins.find((w) => w.url === url) || wins.find((w) => new URL(w.url).origin === self.location.origin);
      if (same) return same.navigate(url).then((w) => (w || same).focus()).catch(() => same.focus());
      return self.clients.openWindow(url);
    })
  );
});
