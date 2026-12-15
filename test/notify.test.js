// WhatsApp booking alerts and app notifications (web push), with network sends captured.
const test = require("node:test");
const assert = require("node:assert");
const http = require("node:http");
const crypto = require("node:crypto");
const sharp = require("sharp");
const { io: ioc } = require("socket.io-client");
const { memoryDb, client } = require("./helpers");

process.env.ADMIN_EMAIL = "admin@example.com";
process.env.ADMIN_PASSWORD = "admin-pass-123";
process.env.CALL_RING_MS = "1500";
process.env.RAZORPAY_KEY_ID = "rzp_test_key";
process.env.RAZORPAY_KEY_SECRET = "rzp_test_secret";
process.env.CALLMEBOT_PHONE = "+919044880666";
process.env.CALLMEBOT_APIKEY = "123456";
process.env.SITE_URL = "https://acharyarajkumarmishra.com";

const db = require("../src/db");
const { ensureServices, ensureConsultTypes, ensureAdmin } = require("../src/lib/seed");
const { createApp } = require("../src/app");
const realtime = require("../src/realtime");
const push = require("../src/lib/push");
const razorpay = require("../src/lib/razorpay");

let server, base, user, admin, JPG, bookingId;
const sockets = [];
const pushed = []; // { endpoint, payload }
const whatsapps = []; // message texts
const gone = new Set(); // endpoints that answer 410
const realFetch = global.fetch;

const emit = (s, ev, data) => new Promise((r) => s.emit(ev, data, r));
const once = (s, ev, ms = 3000) => new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error("timeout " + ev)), ms);
  s.once(ev, (d) => { clearTimeout(t); res(d); });
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const connect = (go) => new Promise((res, rej) => {
  const s = ioc(base, { transports: ["websocket"], extraHeaders: { cookie: go.cookie() }, reconnection: false, forceNew: true });
  sockets.push(s);
  s.on("connect", () => res(s));
  s.on("connect_error", rej);
});
const fakeSub = (name) => ({ endpoint: `https://fcm.googleapis.com/fcm/send/${name}`, keys: { p256dh: "B" + "x".repeat(86), auth: "y".repeat(22) } });
const pushesFor = (name) => pushed.filter((p) => p.endpoint.endsWith("/" + name)).map((p) => p.payload);

test.before(async () => {
  JPG = await sharp({ create: { width: 600, height: 400, channels: 3, background: "#c98a5a" } }).jpeg().toBuffer();
  global.fetch = async (url, opts) => {
    const u = String(url);
    if (u.startsWith("https://api.callmebot.com/")) {
      whatsapps.push(new URL(u).searchParams.get("text"));
      return new Response("Message queued. You will receive it in a few seconds.", { status: 200 });
    }
    return realFetch(url, opts);
  };
  razorpay.createOrder = async ({ amountPaise }) => ({ id: `order_N${Date.now()}`, amount: amountPaise, currency: "INR" });
  push._setSender(async (sub, data) => {
    if (gone.has(sub.endpoint)) { const e = new Error("gone"); e.statusCode = 410; throw e; }
    pushed.push({ endpoint: sub.endpoint, payload: JSON.parse(data) });
  });
  await memoryDb();
  await ensureServices();
  await ensureConsultTypes();
  await ensureAdmin();
  await db.query("UPDATE consult_types SET price = 1500 WHERE name = 'Career / Job'");
  const key = await push.init();
  assert.ok(key && key.length > 80, "VAPID key created");
  const app = createApp();
  server = http.createServer(app);
  realtime.attach(server, { sessionMiddleware: app.locals.sessionMiddleware });
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
  user = client(base);
  admin = client(base);
  await user.form("/register", { name: "Priya Sharma", email: "priya@example.com", password: "secret-123" });
  await admin.form("/login", { email: "admin@example.com", password: "admin-pass-123" });
});

test.after(() => {
  global.fetch = realFetch;
  sockets.forEach((s) => s.close());
  realtime._reset();
  server.close();
});

test("VAPID keys are kept in the database and reused", async () => {
  const k1 = push.publicKey();
  assert.equal(await push.init(), k1);
  assert.equal((await (await user("/api/push/key")).json()).publicKey, k1);
});

test("devices can turn notifications on and off", async () => {
  const subscribe = (go, sub, page) => go.json("/api/push/subscribe", { subscription: sub }, page);
  assert.equal((await subscribe(admin, fakeSub("admin-phone"), "/admin/settings")).status, 200);
  assert.equal((await subscribe(admin, fakeSub("admin-laptop"), "/admin/settings")).status, 200);
  assert.equal((await subscribe(user, fakeSub("priya-phone"), "/account")).status, 200);
  assert.equal((await subscribe(user, { endpoint: "javascript:alert(1)", keys: {} }, "/account")).status, 400);
  assert.equal(Number((await db.one("SELECT COUNT(*) AS n FROM push_subscriptions")).n), 3);
  // without login / CSRF
  assert.equal((await fetch(base + "/api/push/subscribe", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).status, 403);

  const page = await (await admin("/admin/settings")).text();
  assert.match(page, /2 devices on now/);
  assert.match(page, /Connected via <b>CallMeBot<\/b>/);
  assert.match(await (await user("/account")).text(), /data-push-toggle/);

  // test notification
  const r = await (await user.json("/api/push/test", {}, "/account")).json();
  assert.equal(r.ok, true);
  assert.match(pushesFor("priya-phone").pop().title, /Notifications are on/);
});

test("new booking → WhatsApp to Acharya ji + notification on admin devices", async () => {
  whatsapps.length = 0;
  const r = await user.multipart("/account/book/marriage", {
    name: "Priya Sharma", phone: "9876543210", email: "priya@example.com", gender: "Female", dob: "1996-04-12", tob: "06:45",
    pob: "Lucknow, Uttar Pradesh, India", city: "Kanpur", consultTypes: ["Career / Job", "Health"], concern: "When will my career become stable?",
    consultedBefore: "No", preferredMode: "video", preferredDate: "2026-12-20", declaration: "on"
  }, { leftHand: { data: JPG, name: "l.jpg", type: "image/jpeg" }, rightHand: { data: JPG, name: "r.jpg", type: "image/jpeg" } }, "/account/book/marriage");
  assert.equal(r.status, 302);
  bookingId = Number(r.headers.get("location").match(/bookings\/(\d+)/)[1]);
  await sleep(150);
  assert.equal(whatsapps.length, 1);
  const msg = whatsapps[0];
  for (const s of [`New booking #${bookingId}`, "Marriage", "Priya Sharma", "9876543210", "Lucknow", "Kanpur", "Career / Job, Health", "₹1,500 (awaiting payment)", "Video call", "When will my career", `https://acharyarajkumarmishra.com/admin/bookings/${bookingId}`]) {
    assert.ok(msg.includes(s), `WhatsApp text has "${s}"\n${msg}`);
  }
  const p = pushesFor("admin-phone").pop();
  assert.equal(p.kind, "booking");
  assert.match(p.title, /New booking – Priya Sharma/);
  assert.equal(p.url, `/admin/bookings/${bookingId}`);
  assert.equal(pushesFor("admin-laptop").length, 1, "every admin device");
  assert.equal(pushesFor("priya-phone").filter((x) => x.kind === "booking").length, 0, "clients don't get admin alerts");
});

test("payment → WhatsApp + admin notification, only once", async () => {
  whatsapps.length = 0;
  const o = await (await user.json("/api/payments/order", { bookingId }, `/account/bookings/${bookingId}`)).json();
  const sig = crypto.createHmac("sha256", "rzp_test_secret").update(`${o.orderId}|pay_W1`).digest("hex");
  const v = await (await user.json("/api/payments/verify", { razorpay_order_id: o.orderId, razorpay_payment_id: "pay_W1", razorpay_signature: sig }, `/account/bookings/${bookingId}`)).json();
  assert.equal(v.ok, true);
  await sleep(150);
  assert.equal(whatsapps.length, 1);
  assert.match(whatsapps[0], /Payment received – ₹1,500/);
  assert.match(whatsapps[0], /pay_W1/);
  assert.match(pushesFor("admin-phone").pop().title, /Payment received – ₹1,500/);
  // the same payment again (e.g. webhook after verify) doesn't alert twice
  const { markPaid } = require("../src/routes/payments");
  await markPaid(o.orderId, "pay_W1", "");
  await sleep(100);
  assert.equal(whatsapps.length, 1);
});

test("client gets notified when the booking is confirmed / time fixed", async () => {
  const before = pushesFor("priya-phone").length;
  await admin.form(`/admin/bookings/${bookingId}`, { status: "confirmed", paymentStatus: "paid", scheduledAt: "2026-12-20T17:30", adminNotes: "" }, `/admin/bookings/${bookingId}`);
  await sleep(150);
  const p = pushesFor("priya-phone").slice(before);
  assert.equal(p.length, 1);
  assert.match(p[0].title, /Consultation time fixed/);
  assert.match(p[0].body, /20 Dec 2026/);
  assert.equal(p[0].url, `/account/bookings/${bookingId}`);
  // saving again without changes sends nothing
  await admin.form(`/admin/bookings/${bookingId}`, { status: "confirmed", paymentStatus: "paid", scheduledAt: "2026-12-20T17:30", adminNotes: "note" }, `/admin/bookings/${bookingId}`);
  await sleep(150);
  assert.equal(pushesFor("priya-phone").length, before + 1);
});

test("chat messages notify the other side", async () => {
  const cu = await connect(user);
  const ca = await connect(admin);
  await emit(cu, "chat:send", { bookingId, body: "Namaste, I am ready" });
  await sleep(100);
  const a = pushesFor("admin-phone").pop();
  assert.equal(a.kind, "message");
  assert.match(a.title, /Priya Sharma/);
  assert.equal(a.body, "Namaste, I am ready");
  assert.equal(a.url, `/admin/chats/${bookingId}`);
  await emit(ca, "chat:send", { bookingId, body: "Ji, calling at 5:30" });
  await sleep(100);
  const u = pushesFor("priya-phone").pop();
  assert.match(u.title, /Acharya ji/);
  assert.equal(u.url, `/account/bookings/${bookingId}/chat`);
  cu.close();
  ca.close();
});

test("call rings through a notification when the client's app is closed", async () => {
  await sleep(100);
  const ca = await connect(admin);
  const st = await emit(ca, "call:start", { bookingId, kind: "video" });
  assert.equal(st.ok, true, JSON.stringify(st));
  assert.equal(st.viaNotification, true);
  await sleep(100);
  const p = pushesFor("priya-phone").pop();
  assert.equal(p.kind, "call");
  assert.equal(p.requireInteraction, true);
  assert.match(p.title, /Acharya ji is calling/);

  // client taps the notification → app opens → it rings there
  const incoming = new Promise((res) => {
    const s = ioc(base, { transports: ["websocket"], extraHeaders: { cookie: user.cookie() }, reconnection: false, forceNew: true });
    sockets.push(s);
    s.on("call:incoming", (d) => res({ s, d }));
  });
  const { s: cu, d } = await incoming;
  assert.equal(d.callId, st.callId);
  assert.equal(d.kind, "video");
  const acc = once(ca, "call:accepted");
  assert.equal((await emit(cu, "call:accept", { callId: d.callId })).ok, true);
  await acc;
  await emit(ca, "call:end", { callId: d.callId });
  cu.close();
  ca.close();
});

test("missed calls notify the client", async () => {
  await sleep(100);
  const ca = await connect(admin);
  const before = pushesFor("priya-phone").length;
  const st = await emit(ca, "call:start", { bookingId, kind: "voice" });
  assert.equal(st.ok, true);
  await once(ca, "call:ended", 4000);
  await sleep(150);
  const p = pushesFor("priya-phone").slice(before).map((x) => x.title);
  assert.ok(p.some((t) => /Missed call from Acharya ji/.test(t)), JSON.stringify(p));
  ca.close();
});

test("uninstalled devices are cleaned up", async () => {
  gone.add(fakeSub("admin-laptop").endpoint);
  await push.toAdmins({ kind: "update", title: "x", url: "/admin" });
  const left = (await db.many("SELECT endpoint FROM push_subscriptions")).map((r) => r.endpoint);
  assert.ok(!left.includes(fakeSub("admin-laptop").endpoint));
  assert.equal(left.length, 2);
});

test("WhatsApp test button and Cloud API option", async () => {
  whatsapps.length = 0;
  const r = await admin.form("/admin/settings/whatsapp-test", {}, "/admin/settings");
  assert.equal(r.headers.get("location"), "/admin/settings");
  assert.match(await (await admin("/admin/settings")).text(), /Test message sent/);
  assert.match(whatsapps[0], /Test message from your website/);

  const wa = require("../src/lib/whatsapp");
  const saved = { p: process.env.CALLMEBOT_PHONE, k: process.env.CALLMEBOT_APIKEY };
  delete process.env.CALLMEBOT_PHONE;
  delete process.env.CALLMEBOT_APIKEY;
  Object.assign(process.env, { WA_CLOUD_TOKEN: "tok", WA_PHONE_NUMBER_ID: "111", WA_ADMIN_TO: "+91 90448 80666" });
  const calls = [];
  const f = global.fetch;
  let reply = () => new Response(JSON.stringify({ messages: [{ id: "wamid.1" }] }), { status: 200 });
  global.fetch = async (url, opts) => {
    if (!String(url).startsWith("https://graph.facebook.com/")) return f(url, opts);
    calls.push([String(url), JSON.parse(opts.body), opts.headers.Authorization]);
    return reply();
  };
  try {
    assert.equal(wa.provider(), "cloud");
    const b = { _id: 12, serviceName: "Marriage", price: 2300, paymentStatus: "unpaid", preferredMode: "video", preferredDate: "",
      details: { name: "Priya Sharma", phone: "9876543210", email: "", dob: "1996-04-12", tob: "06:45", pob: "Lucknow", city: "Kanpur" },
      consultItems: [{ name: "Career / Job", price: 1500 }], concern: "When will my career\n\nbecome      stable? 🙏🙏 " + "x".repeat(600) };
    const res = await wa.notifyAdmin(wa.bookingText(b, "https://acharyarajkumarmishra.com"));
    assert.equal(res.ok, true);
    const [url, body, auth] = calls[0];
    assert.equal(url, "https://graph.facebook.com/v23.0/111/messages");
    assert.equal(auth, "Bearer tok");
    assert.equal(body.to, "919044880666");
    assert.equal(body.template.name, "website_alert");
    assert.equal(body.template.language.code, "en");
    const params = body.template.components[0].parameters.map((x) => x.text);
    assert.equal(params.length, 3);
    assert.equal(params[0], "new booking #12 from Priya Sharma (9876543210) for Marriage");
    assert.equal(params[2], "https://acharyarajkumarmishra.com/admin/bookings/12");
    for (const p of params) {
      assert.ok(!/[\n\t]/.test(p) && !/ {5}/.test(p), "no new lines, tabs or long spaces");
      assert.ok(!/\p{Extended_Pictographic}/u.test(p), "no emojis");
    }
    assert.ok(params[1].length <= 380 && params[1].endsWith("…"));
    assert.match(params[1], /Fee ₹2,300 \(awaiting payment\) \| Types: Career \/ Job/);

    // Meta's error message is shown on the settings page
    reply = () => new Response(JSON.stringify({ error: { message: "Recipient phone number not in allowed list", code: 131030 } }), { status: 400 });
    const bad = await wa.notifyAdmin(wa.testAlert("https://x"));
    assert.equal(bad.ok, false);
    assert.match(bad.error, /not in allowed list \(code 131030\)/);
    assert.match(await (await admin("/admin/settings")).text(), /Connected via <b>WhatsApp Cloud API<\/b>/);
  } finally {
    global.fetch = f;
    for (const k of ["WA_CLOUD_TOKEN", "WA_PHONE_NUMBER_ID", "WA_ADMIN_TO"]) delete process.env[k];
    process.env.CALLMEBOT_PHONE = saved.p;
    process.env.CALLMEBOT_APIKEY = saved.k;
  }
  // setup steps shown when nothing is configured
  delete process.env.CALLMEBOT_PHONE;
  const setupPage = await (await admin("/admin/settings")).text();
  assert.match(setupPage, /website_alert/);
  assert.match(setupPage, /New update from your website: \{\{1\}\}\. Details: \{\{2\}\}\. Open: \{\{3\}\}/);
  process.env.CALLMEBOT_PHONE = saved.p;
  // not set up → booking still works, nothing thrown
  delete process.env.CALLMEBOT_APIKEY;
  assert.equal((await wa.notifyAdmin("x")).ok, false);
  process.env.CALLMEBOT_APIKEY = saved.k;
});
