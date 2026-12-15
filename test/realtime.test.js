// Chat, alerts and call signalling over Socket.IO, on the real app with in-memory Postgres.
const test = require("node:test");
const assert = require("node:assert");
const http = require("node:http");
const sharp = require("sharp");
const { io: ioc } = require("socket.io-client");
const { memoryDb, client } = require("./helpers");

process.env.ADMIN_EMAIL = "admin@example.com";
process.env.ADMIN_PASSWORD = "admin-pass-123";
process.env.CALL_RING_MS = "400";

const db = require("../src/db");
const { ensureServices, ensureConsultTypes, ensureAdmin } = require("../src/lib/seed");
const { createApp } = require("../src/app");
const realtime = require("../src/realtime");
const turn = require("../src/lib/turn");

let server, base, user, admin, stranger, bookingId, JPG;
const sockets = [];

function cookieOf(go) {
  return go.cookie();
}
function connect(go, extra = {}) {
  return new Promise((resolve, reject) => {
    const s = ioc(base, { transports: ["websocket"], extraHeaders: { cookie: cookieOf(go), ...(extra.headers || {}) }, reconnection: false, forceNew: true });
    sockets.push(s);
    s.on("connect", () => resolve(s));
    s.on("connect_error", (e) => reject(e));
  });
}
const emit = (s, ev, data) => new Promise((r) => s.emit(ev, data, r));
const once = (s, ev, ms = 2000) =>
  new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timeout waiting for ${ev}`)), ms);
    s.once(ev, (d) => { clearTimeout(t); resolve(d); });
  });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test.before(async () => {
  JPG = await sharp({ create: { width: 800, height: 600, channels: 3, background: "#c98a5a" } }).jpeg().toBuffer();
  await memoryDb();
  await ensureServices();
  await ensureConsultTypes();
  await ensureAdmin();
  const app = createApp();
  server = http.createServer(app);
  realtime.attach(server, { sessionMiddleware: app.locals.sessionMiddleware });
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
  user = client(base);
  admin = client(base);
  stranger = client(base);
  await user.form("/register", { name: "Priya Sharma", email: "priya@example.com", password: "secret-123" });
  await stranger.form("/register", { name: "Mohan", email: "mohan@example.com", password: "mohan-pass-1" });
  await admin.form("/login", { email: "admin@example.com", password: "admin-pass-123" });
  const r = await user.multipart("/account/book/marriage", {
    name: "Priya Sharma", phone: "9876543210", email: "priya@example.com", gender: "Female", dob: "1996-04-12", tob: "06:45",
    pob: "Lucknow", city: "Kanpur", consultTypes: ["Career / Job"], concern: "When will my career become stable?",
    consultedBefore: "No", preferredMode: "video", declaration: "on"
  }, { leftHand: { data: JPG, name: "l.jpg", type: "image/jpeg" }, rightHand: { data: JPG, name: "r.jpg", type: "image/jpeg" } }, "/account/book/marriage");
  bookingId = Number(r.headers.get("location").match(/bookings\/(\d+)/)[1]);
});

test.after(() => {
  sockets.forEach((s) => s.close());
  realtime._reset();
  server.close();
});

test("only logged-in users from this site can connect", async () => {
  await assert.rejects(new Promise((res, rej) => {
    const s = ioc(base, { transports: ["websocket"], reconnection: false, forceNew: true });
    sockets.push(s);
    s.on("connect", res);
    s.on("connect_error", rej);
  }), /unauthorized/);
  await assert.rejects(connect(user, { headers: { origin: "https://evil.example" } }));
});

test("chat stays closed until the booking is paid or confirmed", async () => {
  const s = await connect(user);
  const j = await emit(s, "chat:join", { bookingId });
  assert.equal(j.ok, true);
  assert.equal(j.canSend, false);
  const r = await emit(s, "chat:send", { bookingId, body: "hello" });
  assert.equal(r.ok, false);
  assert.match(r.error, /paid or confirmed/);
  const page = await (await user(`/account/bookings/${bookingId}/chat`)).text();
  assert.match(page, /Chat opens once your booking is paid or confirmed/);
  s.close();
});

test("strangers can't join, read or send", async () => {
  const s = await connect(stranger);
  assert.equal((await emit(s, "chat:join", { bookingId })).ok, false);
  assert.equal((await emit(s, "chat:send", { bookingId, body: "hi" })).ok, false);
  assert.equal((await stranger(`/account/bookings/${bookingId}/chat`)).status, 404);
  assert.equal((await stranger(`/admin/chats/${bookingId}`)).status, 403);
  s.close();
});

test("live chat both ways with alerts, unread counts and read ticks", async () => {
  // admin confirms the booking → chat opens
  await admin.form(`/admin/bookings/${bookingId}`, { status: "confirmed", paymentStatus: "not_required", scheduledAt: "", adminNotes: "" }, `/admin/bookings/${bookingId}`);

  const cu = await connect(user);
  const ca = await connect(admin);
  assert.equal((await emit(cu, "chat:join", { bookingId })).canSend, true);
  assert.equal((await emit(ca, "chat:join", { bookingId })).canSend, true);

  // client → admin
  const alertP = once(ca, "alert:message");
  const roomP = once(ca, "chat:message");
  const sent = await emit(cu, "chat:send", { bookingId, body: "Namaste Acharya ji 🙏" });
  assert.equal(sent.ok, true);
  assert.equal(sent.message.role, "user");
  assert.equal((await roomP).body, "Namaste Acharya ji 🙏");
  const alert = await alertP;
  assert.equal(alert.unread, 1);
  assert.equal(alert.name, "Priya Sharma");

  // badge in admin menu + inbox
  assert.match(await (await admin("/admin/chats")).text(), /Namaste Acharya ji/);
  assert.match(await (await admin("/admin")).text(), /data-unread-badge >1</);

  // admin reads → client sees blue ticks
  const readP = once(cu, "chat:read");
  await emit(ca, "chat:read", { bookingId });
  assert.equal((await readP).by, "admin");
  assert.equal(Number((await db.one("SELECT COUNT(*) AS n FROM chat_messages WHERE read_at IS NULL")).n), 0);

  // admin → client (alert carries per-booking unread)
  const userAlert = once(cu, "alert:message");
  assert.equal((await emit(ca, "chat:send", { bookingId, body: "Ji, please send your palm photo." })).ok, true);
  const ua = await userAlert;
  assert.equal(ua.name, "Acharya ji");
  assert.equal(ua.unreadBooking, 1);
  assert.match(await (await user("/account")).text(), /data-unread-badge >1</);

  // empty and oversized messages
  assert.equal((await emit(cu, "chat:send", { bookingId, body: "   " })).ok, false);
  const long = await emit(cu, "chat:send", { bookingId, body: "x".repeat(5000) });
  assert.equal(long.message.body.length, 2000);

  // history renders on the page
  const page = await (await user(`/account/bookings/${bookingId}/chat`)).text();
  assert.match(page, /Namaste Acharya ji/);
  assert.match(page, /please send your palm photo/);
  cu.close();
  ca.close();
});

test("photos and PDFs in chat", async () => {
  const ca = await connect(admin);
  await emit(ca, "chat:join", { bookingId });
  const p = once(ca, "chat:message");
  const fd = new FormData();
  fd.append("_csrf", await user.token(`/account/bookings/${bookingId}/chat`));
  fd.append("caption", "My right palm");
  fd.append("file", new Blob([JPG], { type: "image/jpeg" }), "palm.jpg");
  const r = await user(`/chat/${bookingId}/upload`, { method: "POST", body: fd });
  const j = await r.json();
  assert.equal(j.ok, true, JSON.stringify(j));
  assert.equal(j.message.file.mime, "image/jpeg");
  assert.equal(j.message.body, "My right palm");
  assert.equal((await p).file._id, j.message.file._id);
  const url = `/chat/${bookingId}/files/${j.message.file._id}`;
  assert.equal((await user(url)).status, 200);
  assert.equal((await admin(url)).status, 200);
  assert.equal((await stranger(url)).status, 404);
  // chat photos don't appear among the form uploads
  const formFiles = await db.many("SELECT kind FROM booking_files WHERE booking_id = $1", [bookingId]);
  assert.deepEqual(formFiles.map((f) => f.kind).sort(), ["chat", "leftHand", "rightHand"]);

  const pdf = new FormData();
  pdf.append("_csrf", await admin.token(`/admin/chats/${bookingId}`));
  pdf.append("file", new Blob([Buffer.from("%PDF-1.4\n%%EOF")], { type: "application/pdf" }), "remedies.pdf");
  const pj = await (await admin(`/chat/${bookingId}/upload`, { method: "POST", body: pdf })).json();
  assert.equal(pj.message.file.mime, "application/pdf");

  // bad file and missing token
  const bad = new FormData();
  bad.append("_csrf", await user.token(`/account/bookings/${bookingId}/chat`));
  bad.append("file", new Blob([Buffer.from("not an image")], { type: "image/jpeg" }), "x.jpg");
  assert.equal((await user(`/chat/${bookingId}/upload`, { method: "POST", body: bad })).status, 400);
  const noTok = new FormData();
  noTok.append("file", new Blob([JPG], { type: "image/jpeg" }), "x.jpg");
  assert.equal((await user(`/chat/${bookingId}/upload`, { method: "POST", body: noTok })).status, 403);
  ca.close();
});

test("only Acharya ji can start calls; offline client = missed call", async () => {
  const cu = await connect(user);
  const r = await emit(cu, "call:start", { bookingId, kind: "video" });
  assert.equal(r.ok, false);
  assert.match(r.error, /Only Acharya ji/);
  cu.close();
  await sleep(100);

  const ca = await connect(admin);
  const off = await emit(ca, "call:start", { bookingId, kind: "voice" });
  assert.equal(off.ok, false);
  assert.match(off.error, /not online/);
  const last = await db.one("SELECT body FROM chat_messages WHERE booking_id = $1 ORDER BY id DESC LIMIT 1", [bookingId]);
  assert.match(last.body, /Missed voice call/);
  ca.close();
});

test("video call: ring, answer on one tab, signals relayed only between the two, hang up", async () => {
  const ca = await connect(admin);
  const tab1 = await connect(user);
  const tab2 = await connect(user);
  const other = await connect(stranger);
  await emit(ca, "chat:join", { bookingId });

  const ring1 = once(tab1, "call:incoming");
  const ring2 = once(tab2, "call:incoming");
  const start = await emit(ca, "call:start", { bookingId, kind: "video" });
  assert.equal(start.ok, true);
  assert.equal(start.name, "Priya Sharma");
  const inc = await ring1;
  await ring2;
  assert.equal(inc.kind, "video");
  assert.equal(inc.callId, start.callId);

  // a second call while one is ringing is refused
  assert.equal((await emit(ca, "call:start", { bookingId, kind: "voice" })).ok, false);

  const acceptedP = once(ca, "call:accepted");
  const takenP = once(tab2, "call:taken");
  assert.equal((await emit(tab1, "call:accept", { callId: inc.callId })).ok, true);
  await acceptedP;
  await takenP;
  assert.equal((await emit(tab2, "call:accept", { callId: inc.callId })).ok, false, "can't answer twice");

  // offer/answer/candidates are relayed only between admin and the answering tab
  const gotOffer = once(tab1, "call:signal");
  assert.equal((await emit(ca, "call:signal", { callId: inc.callId, data: { type: "offer", sdp: { type: "offer", sdp: "v=0" } } })).ok, true);
  assert.equal((await gotOffer).data.type, "offer");
  const gotAnswer = once(ca, "call:signal");
  await emit(tab1, "call:signal", { callId: inc.callId, data: { type: "answer", sdp: { type: "answer", sdp: "v=0" } } });
  assert.equal((await gotAnswer).data.type, "answer");
  assert.equal((await emit(other, "call:signal", { callId: inc.callId, data: { type: "offer" } })).ok, false);
  assert.equal((await emit(tab2, "call:signal", { callId: inc.callId, data: { type: "offer" } })).ok, false);

  await sleep(1100);
  const endedA = once(ca, "call:ended");
  const endedU = once(tab1, "call:ended");
  const sys = once(ca, "chat:message");
  assert.equal((await emit(tab1, "call:end", { callId: inc.callId })).ok, true);
  assert.equal((await endedA).reason, "ended");
  await endedU;
  assert.match((await sys).body, /^Video call · 0:0[1-3]$/);
  const row = await db.one("SELECT * FROM calls WHERE id = $1", [inc.callId]);
  assert.equal(row.status, "ended");
  assert.ok(row.answered_at && row.ended_at);
  [ca, tab1, tab2, other].forEach((s) => s.close());
});

test("declined and unanswered calls are logged", async () => {
  const ca = await connect(admin);
  const cu = await connect(user);
  await emit(ca, "chat:join", { bookingId });

  let inc = once(cu, "call:incoming");
  let st = await emit(ca, "call:start", { bookingId, kind: "voice" });
  await inc;
  let ended = once(ca, "call:ended");
  await emit(cu, "call:decline", { callId: st.callId });
  assert.equal((await ended).reason, "declined");

  inc = once(cu, "call:incoming");
  st = await emit(ca, "call:start", { bookingId, kind: "video" });
  await inc;
  ended = once(ca, "call:ended", 3000);
  const logged = once(ca, "chat:message", 3000);
  assert.equal((await ended).reason, "missed"); // CALL_RING_MS = 400ms in tests
  await logged;
  const logs = (await db.many("SELECT body FROM chat_messages WHERE sender_role = 'system' ORDER BY id DESC LIMIT 2")).map((m) => m.body);
  assert.deepEqual(logs, ["Missed video call", "Voice call declined"]);
  ca.close();
  cu.close();
});

test("calls close when the booking is completed", async () => {
  await admin.form(`/admin/bookings/${bookingId}`, { status: "completed", paymentStatus: "not_required" }, `/admin/bookings/${bookingId}`);
  const ca = await connect(admin);
  const cu = await connect(user);
  assert.match((await emit(ca, "call:start", { bookingId, kind: "video" })).error, /paid or confirmed/);
  assert.equal((await emit(cu, "chat:send", { bookingId, body: "one more question" })).ok, false);
  assert.equal((await emit(ca, "chat:send", { bookingId, body: "Follow-up from Acharya ji" })).ok, true, "admin can still follow up");
  assert.match(await (await user(`/account/bookings/${bookingId}/chat`)).text(), /consultation is completed/);
  ca.close();
  cu.close();
});

test("call settings: STUN only, static TURN, Cloudflare and Metered", async () => {
  turn.resetCache();
  let r = await (await user("/api/ice")).json();
  assert.equal(r.relay, false);
  assert.match(JSON.stringify(r.iceServers), /stun:stun.l.google.com/);
  assert.equal((await fetch(base + "/api/ice", { redirect: "manual" })).status, 302, "login required");

  process.env.TURN_URLS = "turn:relay.example.com:3478?transport=udp, turns:relay.example.com:443";
  process.env.TURN_USERNAME = "u";
  process.env.TURN_CREDENTIAL = "p";
  turn.resetCache();
  r = await (await user("/api/ice")).json();
  assert.equal(r.relay, true);
  assert.deepEqual(r.iceServers[1], { urls: ["turn:relay.example.com:3478?transport=udp", "turns:relay.example.com:443"], username: "u", credential: "p" });
  delete process.env.TURN_URLS;

  const realFetch = global.fetch;
  const seen = [];
  global.fetch = async (url, opts) => {
    seen.push([String(url), opts && opts.method]);
    if (String(url).includes("rtc.live.cloudflare.com")) {
      return new Response(JSON.stringify({ iceServers: [{ urls: ["stun:stun.cloudflare.com:3478"] }, { urls: ["turn:turn.cloudflare.com:3478?transport=udp", "turn:turn.cloudflare.com:53?transport=udp", "turns:turn.cloudflare.com:443?transport=tcp"], username: "cfu", credential: "cfp" }] }), { status: 200 });
    }
    if (String(url).includes("metered.live")) return new Response(JSON.stringify([{ urls: "turn:standard.relay.metered.ca:80", username: "mu", credential: "mp" }]), { status: 200 });
    return realFetch(url, opts);
  };
  try {
    process.env.CLOUDFLARE_TURN_KEY_ID = "key123";
    process.env.CLOUDFLARE_TURN_API_TOKEN = "tok";
    const { iceServers, provider, resetCache } = turn;
    resetCache();
    assert.equal(provider(), "cloudflare");
    r = await iceServers();
    assert.equal(r.relay, true);
    assert.ok(!JSON.stringify(r).includes(":53?"), "port 53 removed");
    assert.match(seen[0][0], /keys\/key123\/credentials\/generate-ice-servers/);
    assert.equal(seen[0][1], "POST");
    delete process.env.CLOUDFLARE_TURN_KEY_ID;
    delete process.env.CLOUDFLARE_TURN_API_TOKEN;

    process.env.METERED_DOMAIN = "https://acharya.metered.live/";
    process.env.METERED_API_KEY = "k e y";
    resetCache();
    r = await iceServers();
    assert.match(seen[1][0], /^https:\/\/acharya\.metered\.live\/api\/v1\/turn\/credentials\?apiKey=k%20e%20y$/);
    assert.equal(r.iceServers[1].username, "mu");
  } finally {
    global.fetch = realFetch;
    delete process.env.METERED_DOMAIN;
    delete process.env.METERED_API_KEY;
    turn.resetCache();
  }
});
