// Chat pages (client + admin), chat attachments and call (ICE) settings.
const express = require("express");
const { requireUser, requireAdmin } = require("../middleware/auth");
const { toId, Bookings, Chat, Files } = require("../models");
const { canSend, canView, clientCanChat } = require("../lib/chat");
const uploads = require("../lib/uploads");
const turn = require("../lib/turn");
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

module.exports = router;
