// Chat pages (client + admin), chat attachments and call (ICE) settings.
const express = require("express");
const { requireUser, requireAdmin } = require("../middleware/auth");
const { toId, Bookings, Chat, Files } = require("../models");
const { canSend, canView, clientCanChat } = require("../lib/chat");
const uploads = require("../lib/uploads");
const turn = require("../lib/turn");
const push = require("../lib/push");
const { PushSubs } = require("../models");
const { str } = require("../lib/helpers");

const router = express.Router();

async function room(req, res, next, asAdmin) {
  try {
    const id = toId(req.params.id);
    if (!id) return next();
    const booking = asAdmin ? await Bookings.get(id) : await Bookings.get(id, req.user._id);
    if (!booking || !canView(req.user, booking)) return next();
    const messages = await Chat.list(id);
    res.render("chat/room", {
      title: asAdmin ? `Chat · ${booking.details.name}` : "Chat with Acharya ji",
      booking,
      messages,
      asAdmin,
      canSendNow: canSend(req.user, booking),
      callsOpen: clientCanChat(booking)
    });
  } catch (e) {
    next(e);
  }
}

router.get("/account/bookings/:id/chat", requireUser, (req, res, next) => room(req, res, next, false));
router.get("/admin/chats/:id", requireAdmin, (req, res, next) => room(req, res, next, true));

router.get("/admin/chats", requireAdmin, async (req, res, next) => {
  try {
    res.render("admin/chats", { title: "Chats", threads: await Chat.inbox() });
  } catch (e) {
    next(e);
  }
});

// Photo or PDF in chat (multipart; CSRF checked after the upload is read)
router.post("/chat/:id/upload", requireUser, uploads.receiveChat, async (req, res, next) => {
  try {
    if (!req.checkCsrf || !req.checkCsrf()) return res.status(403).json({ ok: false, error: "Session expired. Please refresh the page." });
    const id = toId(req.params.id);
    const booking = id && (await Bookings.get(id));
    if (!canSend(req.user, booking)) return res.status(403).json({ ok: false, error: "You can't send files in this chat." });
    if (req.uploadErrors.length) return res.status(400).json({ ok: false, error: req.uploadErrors[0] });
    const prepared = await uploads.prepareChatFile(req.file);
    if (prepared.error) return res.status(400).json({ ok: false, error: prepared.error });
    const fileId = await Files.addReturningId(booking._id, prepared.file);
    const msg = await Chat.add({
      bookingId: booking._id,
      role: req.user.role === "admin" ? "admin" : "user",
      senderId: req.user._id,
      body: str(req.body && req.body.caption, 500),
      fileId
    });
    await require("../realtime").publishMessage(booking, msg);
    res.json({ ok: true, message: msg });
  } catch (e) {
    next(e);
  }
});

// Any file belonging to a booking (form uploads or chat attachments) – owner and admins only
router.get("/chat/:id/files/:fileId", requireUser, async (req, res, next) => {
  try {
    const id = toId(req.params.id);
    const fileId = toId(req.params.fileId);
    if (!id || !fileId) return next();
    const booking = await Bookings.get(id);
    if (!canView(req.user, booking)) return next();
    const file = await Files.get(fileId, id);
    if (!file) return next();
    res.set({
      "Content-Type": file.mime,
      "Content-Length": String(file.data.length),
      "Content-Disposition": `${req.query.download ? "attachment" : "inline"}; filename="${file.filename.replace(/"/g, "")}"`,
      "Cache-Control": "private, max-age=3600"
    });
    res.end(file.data);
  } catch (e) {
    next(e);
  }
});

// STUN/TURN servers for calls (short-lived TURN credentials, logged-in users only)
router.get("/api/ice", requireUser, async (req, res, next) => {
  try {
    res.set("Cache-Control", "no-store");
    res.json(await turn.iceServers());
  } catch (e) {
    next(e);
  }
});

/* ---------- app notifications (web push) ---------- */
router.get("/api/push/key", requireUser, (req, res) => res.json({ publicKey: push.publicKey() }));

function validSub(s) {
  return s && typeof s.endpoint === "string" && /^https:\/\//.test(s.endpoint) && s.endpoint.length < 1000 &&
    s.keys && typeof s.keys.p256dh === "string" && typeof s.keys.auth === "string" && s.keys.p256dh.length < 200 && s.keys.auth.length < 100;
}

router.post("/api/push/subscribe", requireUser, async (req, res, next) => {
  try {
    const sub = req.body && req.body.subscription;
    if (!validSub(sub)) return res.status(400).json({ ok: false, error: "Invalid subscription" });
    await PushSubs.save(req.user._id, sub, req.get("user-agent") || "");
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

router.post("/api/push/unsubscribe", requireUser, async (req, res, next) => {
  try {
    const endpoint = String((req.body && req.body.endpoint) || "");
    if (endpoint) await PushSubs.remove(endpoint, req.user._id);
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

router.post("/api/push/test", requireUser, async (req, res, next) => {
  try {
    const n = await push.toUser(req.user._id, {
      kind: "update",
      title: "🔔 Notifications are on",
      body: req.user.role === "admin" ? "You'll be alerted about new bookings, payments and client messages." : "You'll get messages and calls from Acharya ji here.",
      url: req.user.role === "admin" ? "/admin" : "/account",
      tag: "test"
    });
    res.json({ ok: n > 0, sent: n });
  } catch (e) {
    next(e);
  }
});

module.exports = router;
