// Real-time chat, alerts and call signalling (Socket.IO), sharing the website's login session.
//
// Rooms:  user:<id>     every tab of one person (alerts, incoming calls)
//         admins        every admin tab (alerts)
//         booking:<id>  everyone with that booking's chat open
//
// Calls are 1:1 WebRTC between Acharya ji (admin) and the client. The server only relays the
// connection setup ("signals"); audio and video flow directly (or via the TURN relay).
const { Server } = require("socket.io");
const { Users, Bookings, Chat, Calls, PushSubs, toId } = require("./models");
const push = require("./lib/push");
const { canSend, canView, clientCanChat, ownerId, fmtDuration } = require("./lib/chat");

const RING_MS = Number(process.env.CALL_RING_MS) || 45 * 1000;
let io = null;
const calls = new Map(); // callId -> { id, bookingId, kind, adminId, adminSocket, userId, userSocket, answeredAt, timer }

function preview(msg) {
  if (msg.file) return msg.file.mime === "application/pdf" ? "📄 PDF" : "📷 Photo";
  return String(msg.body || "").slice(0, 80);
}

/** Sends a new message to the open chat and alerts the other side. Used by sockets and HTTP uploads. */
async function publishMessage(booking, msg) {
  if (!io) return;
  io.to(`booking:${booking._id}`).emit("chat:message", msg);
  const alert = { bookingId: booking._id, preview: preview(msg), role: msg.role, name: booking.details.name, service: booking.serviceName };
  if (msg.role === "user") {
    io.to("admins").emit("alert:message", { ...alert, unread: await Chat.unreadForAdmin() });
    push.toAdmins({ kind: "message", title: `💬 ${booking.details.name}`, body: alert.preview, url: `/admin/chats/${booking._id}`, tag: `chat-${booking._id}` });
  } else {
    const u = await Chat.unreadForUser(ownerId(booking));
    io.to(`user:${ownerId(booking)}`).emit("alert:message", { ...alert, name: "Acharya ji", unread: u.total, unreadBooking: u.byBooking[booking._id] || 0 });
    push.toUser(ownerId(booking), { kind: "message", title: "💬 Acharya ji", body: alert.preview, url: `/account/bookings/${booking._id}/chat`, tag: `chat-${booking._id}` });
  }
}

async function systemMessage(bookingId, body) {
  const booking = await Bookings.get(bookingId);
  if (!booking) return;
  const msg = await Chat.add({ bookingId, role: "system", body });
  if (io) io.to(`booking:${bookingId}`).emit("chat:message", msg);
}

function incomingPayload(c) {
  return { callId: c.id, kind: c.kind, bookingId: c.bookingId, from: "Acharya Rajkumar Mishra", service: c.service || "" };
}

function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true; // same-origin requests from some browsers omit it; the session cookie is still required
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

function attach(httpServer, { sessionMiddleware }) {
  io = new Server(httpServer, {
    maxHttpBufferSize: 64 * 1024,
    allowRequest: (req, cb) => cb(null, sameOrigin(req)),
    pingInterval: 20000,
    pingTimeout: 20000
  });
  io.engine.use(sessionMiddleware);

  io.use(async (socket, next) => {
    try {
      const id = socket.request.session && socket.request.session.userId;
      const user = id ? await Users.byId(id) : null;
      if (!user || !user.active) return next(new Error("unauthorized"));
      socket.data.user = { _id: user._id, name: user.name, role: user.role };
      next();
    } catch (e) {
      next(e);
    }
  });

  io.on("connection", (socket) => {
    const me = socket.data.user;
    socket.join(`user:${me._id}`);
    if (me.role === "admin") socket.join("admins");
    // Opened the app from a call notification? Ring here too.
    for (const c of calls.values()) {
      if (c.userId === me._id && !c.userSocket) socket.emit("call:incoming", incomingPayload(c));
    }

    // simple flood protection: 15 messages per 10 seconds
    let bucket = { at: Date.now(), n: 0 };
    const allow = () => {
      if (Date.now() - bucket.at > 10000) bucket = { at: Date.now(), n: 0 };
      return ++bucket.n <= 15;
    };
    const safe = (fn) => async (data, ack) => {
      const reply = typeof ack === "function" ? ack : () => {};
      try {
        await fn(data || {}, reply);
      } catch (err) {
        console.error("socket error", err);
        reply({ ok: false, error: "Something went wrong" });
      }
    };

    /* ----- chat ----- */
    socket.on("chat:join", safe(async ({ bookingId }, ack) => {
      const b = await Bookings.get(toId(bookingId));
      if (!canView(me, b)) return ack({ ok: false, error: "Not allowed" });
      socket.join(`booking:${b._id}`);
      ack({ ok: true, canSend: canSend(me, b) });
    }));

    socket.on("chat:leave", safe(async ({ bookingId }, ack) => {
      socket.leave(`booking:${toId(bookingId)}`);
      ack({ ok: true });
    }));

    socket.on("chat:send", safe(async ({ bookingId, body }, ack) => {
      if (!allow()) return ack({ ok: false, error: "You're sending messages too quickly." });
      const text = String(body || "").trim().slice(0, 2000);
      if (!text) return ack({ ok: false, error: "Empty message" });
      const b = await Bookings.get(toId(bookingId));
      if (!canSend(me, b)) return ack({ ok: false, error: me.role === "admin" ? "This booking is cancelled." : "Chat opens once your booking is paid or confirmed." });
      const msg = await Chat.add({ bookingId: b._id, role: me.role === "admin" ? "admin" : "user", senderId: me._id, body: text });
      await publishMessage(b, msg);
      ack({ ok: true, message: msg });
    }));

    socket.on("chat:read", safe(async ({ bookingId }, ack) => {
      const b = await Bookings.get(toId(bookingId));
      if (!canView(me, b)) return ack({ ok: false });
      const role = me.role === "admin" ? "admin" : "user";
      const changed = await Chat.markRead(b._id, role);
      if (changed) io.to(`booking:${b._id}`).emit("chat:read", { bookingId: b._id, by: role });
      if (role === "admin") io.to("admins").emit("alert:counts", { unread: await Chat.unreadForAdmin() });
      else {
        const u = await Chat.unreadForUser(me._id);
        io.to(`user:${me._id}`).emit("alert:counts", { unread: u.total, byBooking: u.byBooking });
      }
      ack({ ok: true });
    }));

    /* ----- calls (Acharya ji calls the client) ----- */
    socket.on("call:start", safe(async ({ bookingId, kind }, ack) => {
      if (me.role !== "admin") return ack({ ok: false, error: "Only Acharya ji can start calls." });
      const b = await Bookings.get(toId(bookingId));
      if (!b) return ack({ ok: false, error: "Booking not found" });
      if (!clientCanChat(b)) return ack({ ok: false, error: "Calls are available for paid or confirmed bookings that are not completed or cancelled." });
      const type = kind === "video" ? "video" : "voice";
      const clientId = ownerId(b);
      for (const c of calls.values()) {
        if (c.userId === clientId || c.adminSocket === socket.id) return ack({ ok: false, error: "There is already a call in progress." });
      }
      const online = (await io.in(`user:${clientId}`).fetchSockets()).length > 0;
      const devices = online ? 0 : await PushSubs.countForUser(clientId);
      if (!online && !devices) {
        const id = await Calls.create({ bookingId: b._id, kind: type, startedBy: me._id });
        await Calls.finish(id, "missed");
        await systemMessage(b._id, `Missed ${type} call – ${b.details.name} was not online`);
        push.toUser(clientId, { kind: "update", title: "📞 Missed call from Acharya ji", body: "Open the chat to reply.", url: `/account/bookings/${b._id}/chat`, tag: `missed-${b._id}` });
        return ack({ ok: false, error: `${b.details.name} is not online and has not turned on notifications. Send a chat message to fix a time.` });
      }
      const id = await Calls.create({ bookingId: b._id, kind: type, startedBy: me._id });
      const call = { id, bookingId: b._id, kind: type, service: b.serviceName, adminId: me._id, adminSocket: socket.id, userId: clientId, userSocket: null, answeredAt: null };
      call.timer = setTimeout(() => endCall(id, "missed"), RING_MS);
      calls.set(id, call);
      io.to(`user:${clientId}`).emit("call:incoming", incomingPayload(call));
      // Also ring through a notification, so it reaches a closed app or a phone in a pocket.
      push.toUser(clientId, {
        kind: "call",
        title: `📞 Acharya ji is calling`,
        body: `${type === "video" ? "Video" : "Voice"} call · tap to answer`,
        url: `/account/bookings/${b._id}/chat`,
        tag: `call-${id}`,
        requireInteraction: true
      });
      ack({ ok: true, callId: id, name: b.details.name, viaNotification: !online });
    }));

    socket.on("call:accept", safe(async ({ callId }, ack) => {
      const c = calls.get(Number(callId));
      if (!c || c.userId !== me._id) return ack({ ok: false, error: "This call has ended." });
      if (c.userSocket) return ack({ ok: false, error: "Call already answered on another device." });
      clearTimeout(c.timer);
      c.userSocket = socket.id;
      c.answeredAt = Date.now();
      await Calls.answered(c.id);
      socket.to(`user:${me._id}`).emit("call:taken", { callId: c.id }); // stop ringing on other tabs
      io.to(c.adminSocket).emit("call:accepted", { callId: c.id });
      ack({ ok: true, kind: c.kind });
    }));

    socket.on("call:decline", safe(async ({ callId }, ack) => {
      const c = calls.get(Number(callId));
      if (!c || c.userId !== me._id || c.userSocket) return ack({ ok: false });
      await endCall(c.id, "declined");
      ack({ ok: true });
    }));

    socket.on("call:signal", safe(async ({ callId, data }, ack) => {
      const c = calls.get(Number(callId));
      if (!c) return ack({ ok: false });
      let to = null;
      if (socket.id === c.adminSocket) to = c.userSocket;
      else if (socket.id === c.userSocket) to = c.adminSocket;
      if (!to) return ack({ ok: false });
      if (JSON.stringify(data || {}).length > 32000) return ack({ ok: false });
      io.to(to).emit("call:signal", { callId: c.id, data });
      ack({ ok: true });
    }));

    socket.on("call:end", safe(async ({ callId }, ack) => {
      const c = calls.get(Number(callId));
      if (!c || (socket.id !== c.adminSocket && socket.id !== c.userSocket)) return ack({ ok: false });
      await endCall(c.id, c.answeredAt ? "ended" : socket.id === c.adminSocket ? "cancelled" : "declined");
      ack({ ok: true });
    }));

    socket.on("disconnect", () => {
      for (const c of calls.values()) {
        if (c.adminSocket === socket.id || c.userSocket === socket.id) endCall(c.id, c.answeredAt ? "ended" : "missed").catch(() => {});
      }
    });
  });

  return io;
}

async function endCall(id, status) {
  const c = calls.get(id);
  if (!c) return;
  calls.delete(id);
  clearTimeout(c.timer);
  const payload = { callId: id, reason: status };
  io.to(c.adminSocket).emit("call:ended", payload);
  io.to(`user:${c.userId}`).emit("call:ended", payload);
  await Calls.finish(id, status === "cancelled" ? "missed" : status);
  const label = c.kind === "video" ? "Video call" : "Voice call";
  const text =
    status === "ended" && c.answeredAt ? `${label} · ${fmtDuration((Date.now() - c.answeredAt) / 1000)}`
    : status === "declined" ? `${label} declined`
    : `Missed ${label.toLowerCase()}`;
  await systemMessage(c.bookingId, text);
  if (status === "missed" || status === "cancelled") {
    push.toUser(c.userId, { kind: "update", title: "📞 Missed call from Acharya ji", body: "Open the chat to reply.", url: `/account/bookings/${c.bookingId}/chat`, tag: `call-${id}` });
  }
}

function _reset() {
  for (const c of calls.values()) clearTimeout(c.timer);
  calls.clear();
}

module.exports = { attach, publishMessage, _reset };
