/* Chat page: live messages, photo/PDF upload, read ticks. Uses the shared socket from realtime.js. */
(function () {
  "use strict";
  var root = document.getElementById("chat");
  if (!root || !window.ARM || !window.ARM.socket) return;
  var socket = window.ARM.socket;
  document.body.classList.add("chat-page"); // hides the floating WhatsApp button over the send box
  var bookingId = Number(root.dataset.booking);
  var me = root.dataset.role; // "admin" | "user"
  var log = document.getElementById("chatLog");
  var form = document.getElementById("chatForm");
  var input = document.getElementById("chatInput");
  var fileInput = document.getElementById("chatFile");
  var status = document.getElementById("chatStatus");
  var csrf = document.querySelector('meta[name="csrf-token"]') ? document.querySelector('meta[name="csrf-token"]').content : "";
  var seen = {};
  log.querySelectorAll(".msg[data-id]").forEach(function (m) { seen[m.dataset.id] = true; });

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function when(d) {
    return new Date(d).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
  }
  function nearBottom() { return log.scrollHeight - log.scrollTop - log.clientHeight < 120; }
  function toBottom() { log.scrollTop = log.scrollHeight; }

  function render(m) {
    if (seen[m._id]) return;
    seen[m._id] = true;
    var empty = document.getElementById("chatEmpty");
    if (empty) empty.remove();
    var stick = nearBottom() || m.role === me;
    var div;
    if (m.role === "system") {
      div = el("div", "msg msg-system");
      div.appendChild(el("span", null, m.body));
    } else {
      var mine = m.role === me;
      div = el("div", "msg " + (mine ? "msg-me" : "msg-them"));
      div.dataset.role = m.role;
      if (m.file) {
        var url = "/chat/" + bookingId + "/files/" + m.file._id;
        var a = el("a");
        a.href = url;
        a.target = "_blank";
        a.rel = "noopener";
        if (m.file.mime === "application/pdf") {
          a.className = "msg-file";
          a.textContent = "📄 " + m.file.filename;
        } else {
          var img = el("img", "msg-img");
          img.src = url;
          img.alt = "Photo";
          img.addEventListener("load", function () { if (stick) toBottom(); });
          a.appendChild(img);
        }
        div.appendChild(a);
      }
      if (m.body) div.appendChild(el("p", null, m.body));
    }
    div.dataset.id = m._id;
    var t = el("time", null, when(m.createdAt));
    if (m.role === me) {
      var ticks = el("span", "msg-ticks" + (m.readAt ? " read" : ""));
      ticks.setAttribute("role", "img");
      ticks.setAttribute("aria-label", m.readAt ? "Read" : "Sent");
      t.appendChild(document.createTextNode(" "));
      t.appendChild(ticks);
    }
    div.appendChild(t);
    log.appendChild(div);
    if (stick) toBottom();
  }

  function markRead() {
    if (document.visibilityState === "visible") socket.emit("chat:read", { bookingId: bookingId });
  }

  function join() {
    socket.emit("chat:join", { bookingId: bookingId }, function (r) {
      if (r && r.ok) markRead();
    });
  }
  socket.on("connect", join);
  if (socket.connected) join();
  document.addEventListener("visibilitychange", markRead);

  socket.on("chat:message", function (m) {
    if (Number(m.booking) !== bookingId) return;
    render(m);
    if (m.role !== me && m.role !== "system") {
      markRead();
      if (document.visibilityState !== "visible" && window.ARM.ding) window.ARM.ding();
    }
  });

  socket.on("chat:read", function (d) {
    if (Number(d.bookingId) !== bookingId || d.by === me) return;
    log.querySelectorAll('.msg-me .msg-ticks:not(.read)').forEach(function (t) { t.classList.add("read"); t.setAttribute("aria-label", "Read"); });
  });

  function say(text, bad) {
    if (!status) return;
    status.textContent = text || "";
    status.classList.toggle("bad", Boolean(bad));
  }

  if (form) {
    var send = function () {
      var text = input.value.trim();
      if (!text) return;
      var btn = document.getElementById("chatSend");
      btn.disabled = true;
      socket.timeout(10000).emit("chat:send", { bookingId: bookingId, body: text }, function (err, r) {
        btn.disabled = false;
        if (err) return say("Not sent – check your connection and try again.", true);
        if (!r || !r.ok) return say((r && r.error) || "Not sent.", true);
        say("");
        input.value = "";
        input.style.height = "";
        render(r.message);
        input.focus();
      });
    };
    form.addEventListener("submit", function (e) { e.preventDefault(); send(); });
    input.addEventListener("keydown", function (e) {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing && window.matchMedia("(pointer:fine)").matches) {
        e.preventDefault();
        send();
      }
    });
    input.addEventListener("input", function () {
      input.style.height = "";
      input.style.height = Math.min(input.scrollHeight, 160) + "px";
    });

    fileInput.addEventListener("change", function () {
      var f = fileInput.files && fileInput.files[0];
      if (!f) return;
      if (f.size > 10 * 1024 * 1024) { say("That file is larger than 10 MB.", true); fileInput.value = ""; return; }
      var fd = new FormData();
      fd.append("_csrf", csrf);
      fd.append("caption", input.value.trim());
      fd.append("file", f);
      say("Sending " + f.name + "…");
      fetch("/chat/" + bookingId + "/upload", { method: "POST", body: fd, credentials: "same-origin" })
        .then(function (r) { return r.json(); })
        .then(function (r) {
          fileInput.value = "";
          if (!r.ok) return say(r.error || "Upload failed.", true);
          say("");
          input.value = "";
          render(r.message);
        })
        .catch(function () { fileInput.value = ""; say("Upload failed – check your connection.", true); });
    });
  }

  toBottom();
})();
