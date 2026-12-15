/*
 * App notifications: turn on/off, and a one-time friendly prompt.
 * Any element with [data-push-toggle] becomes an on/off button; [data-push-status] shows the state.
 */
(function () {
  "use strict";
  var supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  var csrfMeta = document.querySelector('meta[name="csrf-token"]');
  var csrf = csrfMeta ? csrfMeta.content : "";
  var isAdmin = document.body.classList.contains("admin");

  function post(url, body) {
    return fetch(url, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf, Accept: "application/json" },
      body: JSON.stringify(body || {})
    }).then(function (r) { return r.json().catch(function () { return { ok: false }; }); });
  }
  function keyBytes(b64) {
    var pad = "=".repeat((4 - (b64.length % 4)) % 4);
    var raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
    var out = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }
  function reg() { return navigator.serviceWorker.register("/sw.js").then(function () { return navigator.serviceWorker.ready; }); }

  function currentSub() {
    if (!supported) return Promise.resolve(null);
    return reg().then(function (r) { return r.pushManager.getSubscription(); });
  }

  function state() {
    if (!supported) return Promise.resolve("unsupported");
    if (Notification.permission === "denied") return Promise.resolve("blocked");
    return currentSub().then(function (s) { return s && Notification.permission === "granted" ? "on" : "off"; });
  }

  function enable() {
    if (!supported) return Promise.resolve("unsupported");
    return Notification.requestPermission().then(function (p) {
      if (p !== "granted") return p === "denied" ? "blocked" : "off";
      return fetch("/api/push/key", { credentials: "same-origin" }).then(function (r) { return r.json(); }).then(function (k) {
        return reg().then(function (r) {
          return r.pushManager.getSubscription().then(function (old) {
            return old || r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(k.publicKey) });
          });
        });
      }).then(function (sub) {
        return post("/api/push/subscribe", { subscription: sub.toJSON() });
      }).then(function (r) { return r.ok ? "on" : "off"; });
    });
  }

  function disable() {
    return currentSub().then(function (s) {
      if (!s) return "off";
      var endpoint = s.endpoint;
      return s.unsubscribe().then(function () { return post("/api/push/unsubscribe", { endpoint: endpoint }); }).then(function () { return "off"; });
    });
  }

  var LABEL = {
    on: "🔔 Notifications are on",
    off: "🔕 Notifications are off",
    blocked: "Notifications are blocked in your browser settings",
    unsupported: "This browser can't show notifications (on iPhone: add the site to your Home Screen first)"
  };

  function paint(s) {
    document.querySelectorAll("[data-push-status]").forEach(function (el) { el.textContent = LABEL[s] || ""; });
    if (s === "error") document.querySelectorAll("[data-push-status]").forEach(function (el) { el.textContent = "Couldn't turn on notifications in this browser – please try Chrome or the Android app."; });
    document.querySelectorAll("[data-push-toggle]").forEach(function (b) {
      b.disabled = s === "unsupported" || s === "blocked";
      b.textContent = s === "on" ? "Turn off" : "Turn on notifications";
      b.dataset.state = s;
    });
    document.querySelectorAll("[data-push-test]").forEach(function (b) { b.hidden = s !== "on"; });
  }

  document.addEventListener("click", function (e) {
    var b = e.target.closest("[data-push-toggle]");
    if (b) {
      b.disabled = true;
      (b.dataset.state === "on" ? disable() : enable()).then(paint, function () { paint("error"); b.disabled = false; });
      return;
    }
    var t = e.target.closest("[data-push-test]");
    if (t) {
      t.disabled = true;
      post("/api/push/test").then(function (r) {
        t.disabled = false;
        t.textContent = r.ok ? "Test sent ✓" : "Not delivered – try turning notifications off and on";
      });
    }
  });

  state().then(function (s) {
    paint(s);
    // Keep the server's copy fresh (browsers sometimes rotate subscriptions)
    if (s === "on") currentSub().then(function (sub) { if (sub) post("/api/push/subscribe", { subscription: sub.toJSON() }); });
    // One-time friendly prompt (never on the page that already has the switch)
    var dismissed = false;
    try { dismissed = localStorage.getItem("arm-push-prompt") === "no"; } catch (err) { /* private mode */ }
    if (s !== "off" || dismissed || document.querySelector("[data-push-toggle]")) return;
    var bar = document.createElement("div");
    bar.className = "push-prompt";
    bar.setAttribute("role", "dialog");
    bar.setAttribute("aria-label", "Turn on notifications");
    var text = document.createElement("p");
    text.textContent = isAdmin ? "Get a pop-up for every new booking, payment and client message – even when this app is closed." : "Get Acharya ji's messages and calls as pop-ups, even when this app is closed.";
    var on = document.createElement("button");
    on.className = "btn btn-primary btn-sm";
    on.type = "button";
    on.textContent = "Turn on";
    var later = document.createElement("button");
    later.className = "btn btn-sm push-later";
    later.type = "button";
    later.textContent = "Not now";
    var row = document.createElement("div");
    row.appendChild(on);
    row.appendChild(later);
    bar.appendChild(text);
    bar.appendChild(row);
    document.body.appendChild(bar);
    later.addEventListener("click", function () {
      try { localStorage.setItem("arm-push-prompt", "no"); } catch (err) { /* ignore */ }
      bar.remove();
    });
    on.addEventListener("click", function () {
      on.disabled = true;
      enable().then(function (r) {
        paint(r);
        text.textContent = r === "on" ? "🔔 Done! You'll get notifications here." : LABEL[r];
        setTimeout(function () { bar.remove(); }, 2500);
      }, function () {
        text.textContent = "Couldn't turn on notifications in this browser. Please try Chrome, or the Android app.";
        on.remove();
        later.textContent = "OK";
      });
    });
  });

  window.ARM = window.ARM || {};
  window.ARM.push = { enable: enable, disable: disable, state: state };
})();
