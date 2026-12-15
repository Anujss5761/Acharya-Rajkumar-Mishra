/*
 * Live connection for logged-in users: new-message alerts, unread badges and voice/video calls.
 * Loaded on every page (website, admin and the Android app), so calls can ring anywhere.
 */
(function () {
  "use strict";
  if (typeof io !== "function") return;

  var socket = io({ transports: ["websocket", "polling"] });
  window.ARM = window.ARM || {};
  window.ARM.socket = socket;

  /* ---------------- sounds (no audio files needed) ---------------- */
  var audioCtx = null;
  function ctx() {
    if (!audioCtx) {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (AC) audioCtx = new AC();
    }
    if (audioCtx && audioCtx.state === "suspended") audioCtx.resume().catch(function () {});
    return audioCtx;
  }
  // Browsers only allow sound after the person has tapped the page once.
  ["pointerdown", "keydown", "touchstart"].forEach(function (ev) {
    window.addEventListener(ev, function () { ctx(); }, { once: true, passive: true });
  });
  function tone(freq, start, dur, vol) {
    var c = ctx();
    if (!c) return;
    var o = c.createOscillator(), g = c.createGain();
    o.type = "sine";
    o.frequency.value = freq;
    g.gain.setValueAtTime(0, c.currentTime + start);
    g.gain.linearRampToValueAtTime(vol || 0.15, c.currentTime + start + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + start + dur);
    o.connect(g).connect(c.destination);
    o.start(c.currentTime + start);
    o.stop(c.currentTime + start + dur + 0.05);
  }
  function ding() { tone(880, 0, 0.18); tone(1320, 0.12, 0.25); }
  var ringTimer = null;
  function startRing() {
    stopRing();
    var ring = function () { tone(440, 0, 0.4, 0.2); tone(480, 0, 0.4, 0.2); tone(440, 0.6, 0.4, 0.2); tone(480, 0.6, 0.4, 0.2); };
    ring();
    ringTimer = setInterval(ring, 2500);
    if (navigator.vibrate) navigator.vibrate([400, 200, 400]);
  }
  function stopRing() {
    if (ringTimer) clearInterval(ringTimer);
    ringTimer = null;
    if (navigator.vibrate) navigator.vibrate(0);
  }

  /* ---------------- badges & toasts ---------------- */
  function setBadges(n) {
    document.querySelectorAll("[data-unread-badge]").forEach(function (el) {
      el.textContent = n > 99 ? "99+" : String(n);
      el.hidden = !n;
    });
  }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  var toastBox = null;
  function toast(title, body, href) {
    if (!toastBox) {
      toastBox = el("div", "arm-toasts");
      toastBox.setAttribute("role", "status");
      document.body.appendChild(toastBox);
    }
    var t = el(href ? "a" : "div", "arm-toast");
    if (href) t.href = href;
    t.appendChild(el("b", null, title));
    if (body) t.appendChild(el("span", null, body));
    toastBox.appendChild(t);
    setTimeout(function () { t.classList.add("out"); setTimeout(function () { t.remove(); }, 400); }, 6000);
  }
  function chatHref(bookingId) {
    return document.body.classList.contains("admin") ? "/admin/chats/" + bookingId : "/account/bookings/" + bookingId + "/chat";
  }
  function viewingChat(bookingId) {
    var c = document.getElementById("chat");
    return c && String(c.dataset.booking) === String(bookingId) && document.visibilityState === "visible";
  }

  socket.on("alert:message", function (a) {
    if (viewingChat(a.bookingId)) return; // the chat page shows it already
    setBadges(a.unread || 0);
    ding();
    toast("💬 " + (a.name || "New message"), a.preview || "", chatHref(a.bookingId));
    if (document.visibilityState !== "visible" && "Notification" in window && Notification.permission === "granted") {
      try { new Notification(a.name || "New message", { body: a.preview || "", icon: "/icons/icon-192.png", tag: "chat-" + a.bookingId }); } catch (e) { /* ignore */ }
    }
  });
  socket.on("alert:counts", function (c) { setBadges(c.unread || 0); });

  /* ---------------- calls (WebRTC) ---------------- */
  var call = null; // { id, kind, role, bookingId, pc, local, pending:[], startedAt, timer, ui }
  var overlay = null;

  function getIce() {
    return fetch("/api/ice", { credentials: "same-origin" }).then(function (r) { return r.json(); }).catch(function () {
      return { iceServers: [{ urls: "stun:stun.l.google.com:19302" }] };
    });
  }

  function buildOverlay() {
    if (overlay) return overlay;
    overlay = el("div", "call-overlay");
    overlay.hidden = true;
    overlay.innerHTML =
      '<video class="call-remote" autoplay playsinline></video>' +
      '<audio class="call-audio" autoplay></audio>' +
      '<video class="call-local" autoplay playsinline muted></video>' +
      '<div class="call-info"><div class="call-avatar">ॐ</div><b class="call-name"></b><span class="call-state"></span></div>' +
      '<div class="call-actions">' +
      '<button type="button" class="call-btn mute" data-act="mute" aria-label="Mute microphone">🎙️<small>Mute</small></button>' +
      '<button type="button" class="call-btn cam" data-act="cam" aria-label="Turn camera off">📷<small>Camera</small></button>' +
      '<button type="button" class="call-btn flip" data-act="flip" aria-label="Switch camera">🔄<small>Flip</small></button>' +
      '<button type="button" class="call-btn decline" data-act="decline" aria-label="Decline">✖<small>Decline</small></button>' +
      '<button type="button" class="call-btn accept" data-act="accept" aria-label="Answer">✔<small>Answer</small></button>' +
      '<button type="button" class="call-btn end" data-act="end" aria-label="End call"><span>📞</span><small>End</small></button>' +
      "</div>";
    document.body.appendChild(overlay);
    overlay.addEventListener("click", function (e) {
      var b = e.target.closest("[data-act]");
      if (!b) return;
      var act = b.getAttribute("data-act");
      if (act === "accept") accept();
      else if (act === "decline") decline();
      else if (act === "end") hangUp();
      else if (act === "mute") toggleTrack("audio", b);
      else if (act === "cam") toggleTrack("video", b);
      else if (act === "flip") flipCamera();
    });
    return overlay;
  }

  function ui(mode, name, state) {
    var o = buildOverlay();
    o.hidden = false;
    o.className = "call-overlay mode-" + mode + " kind-" + (call ? call.kind : "voice");
    if (name != null) o.querySelector(".call-name").textContent = name;
    if (state != null) o.querySelector(".call-state").textContent = state;
  }
  function setState(text) { if (overlay) overlay.querySelector(".call-state").textContent = text; }

  function cleanup(message) {
    stopRing();
    if (call) {
      clearInterval(call.timer);
      if (call.pc) { try { call.pc.close(); } catch (e) { /* ignore */ } }
      if (call.local) call.local.getTracks().forEach(function (t) { t.stop(); });
    }
    call = null;
    if (overlay) {
      overlay.querySelector(".call-remote").srcObject = null;
      overlay.querySelector(".call-local").srcObject = null;
      overlay.querySelector(".call-audio").srcObject = null;
      if (message) {
        ui("ended", null, message);
        setTimeout(function () { if (!call) overlay.hidden = true; }, 2200);
      } else overlay.hidden = true;
    }
  }

  function getMedia(kind) {
    var c = { audio: { echoCancellation: true, noiseSuppression: true }, video: kind === "video" ? { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 } } : false };
    return navigator.mediaDevices.getUserMedia(c);
  }

  function mediaError(err) {
    var name = err && err.name;
    if (name === "NotAllowedError") return "Please allow microphone" + (call && call.kind === "video" ? " and camera" : "") + " access in your browser, then try again.";
    if (name === "NotFoundError") return "No microphone" + (call && call.kind === "video" ? "/camera" : "") + " was found on this device.";
    return "Could not start your microphone or camera.";
  }

  function makePc(ice) {
    var pc = new RTCPeerConnection({ iceServers: ice.iceServers });
    pc.onicecandidate = function (e) {
      if (e.candidate && call) socket.emit("call:signal", { callId: call.id, data: { type: "candidate", candidate: e.candidate } });
    };
    pc.ontrack = function (e) {
      var stream = e.streams[0];
      var o = buildOverlay();
      o.querySelector(".call-audio").srcObject = stream;
      if (call && call.kind === "video") o.querySelector(".call-remote").srcObject = stream;
    };
    pc.onconnectionstatechange = function () {
      if (!call) return;
      var s = pc.connectionState;
      if (s === "connected") {
        if (!call.startedAt) {
          call.startedAt = Date.now();
          call.timer = setInterval(function () {
            var sec = Math.round((Date.now() - call.startedAt) / 1000);
            setState(Math.floor(sec / 60) + ":" + String(sec % 60).padStart(2, "0"));
          }, 1000);
        }
        ui("live");
      } else if (s === "disconnected") setState("Reconnecting…");
      else if (s === "failed") {
        socket.emit("call:end", { callId: call.id });
        cleanup(ice.relay ? "Connection lost." : "Could not connect. The network may block calls – a TURN relay is needed (see setup guide).");
      }
    };
    call.local.getTracks().forEach(function (t) { pc.addTrack(t, call.local); });
    return pc;
  }

  function showLocal() {
    if (call && call.kind === "video") buildOverlay().querySelector(".call-local").srcObject = call.local;
  }

  // Admin: start a call
  function start(bookingId, kind) {
    if (call) return;
    if (!window.RTCPeerConnection || !navigator.mediaDevices) { alert("This browser does not support calls. Please use Chrome."); return; }
    ctx();
    call = { id: null, kind: kind, role: "caller", bookingId: bookingId, pending: [] };
    ui("outgoing", "Connecting…", kind === "video" ? "Starting camera…" : "Starting microphone…");
    Promise.all([getMedia(kind), getIce()]).then(function (res) {
      if (!call) { res[0].getTracks().forEach(function (t) { t.stop(); }); return; }
      call.local = res[0];
      call.ice = res[1];
      showLocal();
      socket.emit("call:start", { bookingId: bookingId, kind: kind }, function (r) {
        if (!call) return;
        if (!r || !r.ok) return cleanup((r && r.error) || "Could not start the call.");
        call.id = r.callId;
        ui("outgoing", r.name, "Ringing…");
      });
    }).catch(function (err) { cleanup(mediaError(err)); });
  }

  socket.on("call:accepted", function (d) {
    if (!call || call.id !== d.callId || call.role !== "caller") return;
    setState("Connecting…");
    call.pc = makePc(call.ice);
    call.pc.createOffer().then(function (offer) {
      return call.pc.setLocalDescription(offer).then(function () {
        socket.emit("call:signal", { callId: call.id, data: { type: "offer", sdp: offer } });
      });
    }).catch(function () { hangUp(); });
  });

  // Client: incoming call
  socket.on("call:incoming", function (d) {
    if (call) return; // busy – the caller will time out
    call = { id: d.callId, kind: d.kind, role: "callee", bookingId: d.bookingId, pending: [] };
    ui("incoming", d.from, (d.kind === "video" ? "Incoming video call" : "Incoming voice call") + " · " + (d.service || ""));
    startRing();
    if (document.visibilityState !== "visible" && "Notification" in window && Notification.permission === "granted") {
      try { new Notification("Incoming " + d.kind + " call", { body: d.from, icon: "/icons/icon-192.png", tag: "call", requireInteraction: true }); } catch (e) { /* ignore */ }
    }
  });

  function accept() {
    if (!call || call.role !== "callee") return;
    stopRing();
    ctx();
    setState(call.kind === "video" ? "Starting camera…" : "Starting microphone…");
    Promise.all([getMedia(call.kind), getIce()]).then(function (res) {
      if (!call) { res[0].getTracks().forEach(function (t) { t.stop(); }); return; }
      call.local = res[0];
      call.ice = res[1];
      showLocal();
      socket.emit("call:accept", { callId: call.id }, function (r) {
        if (!call) return;
        if (!r || !r.ok) return cleanup((r && r.error) || "This call has ended.");
        ui("connecting", null, "Connecting…");
        call.pc = makePc(call.ice);
        flushPending();
      });
    }).catch(function (err) {
      var msg = mediaError(err);
      socket.emit("call:decline", { callId: call.id });
      cleanup(msg);
    });
  }

  function decline() {
    if (!call) return;
    socket.emit("call:decline", { callId: call.id });
    cleanup("Call declined");
  }

  function hangUp() {
    if (!call) return;
    if (call.id) socket.emit("call:end", { callId: call.id });
    cleanup("Call ended");
  }

  function flushPending() {
    var p = call.pending;
    call.pending = [];
    p.forEach(handleSignal);
  }

  function handleSignal(data) {
    var pc = call && call.pc;
    if (!pc) { call.pending.push(data); return; }
    if (data.type === "offer") {
      pc.setRemoteDescription(data.sdp).then(function () { return pc.createAnswer(); }).then(function (ans) {
        return pc.setLocalDescription(ans).then(function () {
          socket.emit("call:signal", { callId: call.id, data: { type: "answer", sdp: ans } });
          call.remoteSet = true;
          (call.iceQueue || []).forEach(function (c) { pc.addIceCandidate(c).catch(function () {}); });
          call.iceQueue = [];
        });
      }).catch(function () { hangUp(); });
    } else if (data.type === "answer") {
      pc.setRemoteDescription(data.sdp).then(function () {
        call.remoteSet = true;
        (call.iceQueue || []).forEach(function (c) { pc.addIceCandidate(c).catch(function () {}); });
        call.iceQueue = [];
      }).catch(function () { hangUp(); });
    } else if (data.type === "candidate") {
      if (!call.remoteSet) (call.iceQueue = call.iceQueue || []).push(data.candidate);
      else pc.addIceCandidate(data.candidate).catch(function () {});
    }
  }

  socket.on("call:signal", function (d) {
    if (!call || call.id !== d.callId) return;
    handleSignal(d.data || {});
  });

  socket.on("call:taken", function (d) {
    if (call && call.id === d.callId && !call.pc) cleanup(); // answered on another tab/device
  });

  socket.on("call:ended", function (d) {
    if (!call || call.id !== d.callId) return;
    var why = { missed: call.role === "caller" ? "No answer" : "Missed call", declined: call.role === "caller" ? "Call declined" : "Call declined", ended: "Call ended" }[d.reason] || "Call ended";
    cleanup(why);
  });

  function toggleTrack(kind, btn) {
    if (!call || !call.local) return;
    var tracks = kind === "audio" ? call.local.getAudioTracks() : call.local.getVideoTracks();
    if (!tracks.length) return;
    var on = !tracks[0].enabled;
    tracks.forEach(function (t) { t.enabled = on; });
    btn.classList.toggle("off", !on);
  }

  var facing = "user";
  function flipCamera() {
    if (!call || !call.local || call.kind !== "video" || !call.pc) return;
    facing = facing === "user" ? "environment" : "user";
    navigator.mediaDevices.getUserMedia({ video: { facingMode: facing } }).then(function (s) {
      var track = s.getVideoTracks()[0];
      var sender = call.pc.getSenders().find(function (x) { return x.track && x.track.kind === "video"; });
      if (sender) sender.replaceTrack(track);
      call.local.getVideoTracks().forEach(function (t) { call.local.removeTrack(t); t.stop(); });
      call.local.addTrack(track);
      buildOverlay().querySelector(".call-local").srcObject = call.local;
    }).catch(function () { /* only one camera */ });
  }

  window.addEventListener("beforeunload", function () { if (call && call.id) socket.emit("call:end", { callId: call.id }); });

  // Call buttons on admin pages: any [data-call] inside an element with data-booking
  document.addEventListener("click", function (e) {
    var b = e.target.closest("[data-call]");
    if (!b || b.disabled) return;
    var holder = b.closest("[data-booking]");
    if (holder) start(Number(holder.dataset.booking), b.getAttribute("data-call"));
  });

  // Ask once for desktop notifications (admins), so messages/calls show when the tab is hidden
  if (document.body.classList.contains("admin") && "Notification" in window && Notification.permission === "default") {
    window.addEventListener("pointerdown", function () { Notification.requestPermission().catch(function () {}); }, { once: true });
  }

  window.ARM.call = { start: start, hangUp: hangUp, get active() { return call; } };
  window.ARM.ding = ding;
  window.ARM.setBadges = setBadges;
})();
