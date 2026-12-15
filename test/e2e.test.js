// End-to-end: real app + in-memory Postgres. Razorpay's order API is stubbed; signatures are real HMACs.
const test = require("node:test");
const assert = require("node:assert");
const crypto = require("node:crypto");
const { memoryDb, client } = require("./helpers");

process.env.RAZORPAY_KEY_ID = "rzp_test_key";
process.env.RAZORPAY_KEY_SECRET = "rzp_test_secret";
process.env.RAZORPAY_WEBHOOK_SECRET = "whsec_e2e";
process.env.ADMIN_EMAIL = "admin@example.com";
process.env.ADMIN_PASSWORD = "admin-pass-123";

const db = require("../src/db");
const razorpay = require("../src/lib/razorpay");
const { ensureServices, ensureAdmin } = require("../src/lib/seed");
const { createApp } = require("../src/app");

let server, base, user, admin;
let orderSeq = 0;
razorpay.createOrder = async ({ amountPaise }) => ({ id: `order_T${++orderSeq}`, amount: amountPaise, currency: "INR" });
const sign = (orderId, paymentId) => crypto.createHmac("sha256", process.env.RAZORPAY_KEY_SECRET).update(`${orderId}|${paymentId}`).digest("hex");
const loc = (r) => r.headers.get("location");

test.before(async () => {
  await memoryDb();
  assert.equal(await ensureServices(), 12);
  assert.ok(await ensureAdmin());
  const app = createApp();
  await new Promise((r) => (server = app.listen(0, r)));
  base = `http://127.0.0.1:${server.address().port}`;
  user = client(base);
  admin = client(base);
});
test.after(() => server.close());

test("home and services list the seeded services", async () => {
  const home = await (await fetch(base + "/")).text();
  assert.match(home, /Kundli Dosh/);
  assert.match(home, /Fee on request/);
  const svc = await (await fetch(base + "/services")).text();
  assert.equal((svc.match(/class="card svc"/g) || []).length, 12);
  assert.equal((await fetch(base + "/services/marriage")).status, 200);
  assert.equal((await fetch(base + "/services/nope")).status, 404);
});

test("register, duplicate email, logout, login", async () => {
  let r = await user.form("/register", { name: "Priya Sharma", email: "Priya@Example.com", phone: "9876543210", password: "secret-123" });
  assert.equal(r.status, 302);
  assert.equal(loc(r), "/account");
  assert.match(await (await user("/account")).text(), /Namaste, Priya/);

  const other = client(base);
  r = await other.form("/register", { name: "X", email: "priya@example.com", password: "another-123" });
  assert.equal(r.status, 400);
  assert.match(await r.text(), /already exists/);

  r = await user.form("/logout", {}, "/account");
  assert.equal(loc(r), "/");
  assert.equal(loc(await user("/account")), "/login");

  r = await user.form("/login", { email: "priya@example.com", password: "wrong-pass" });
  assert.equal(r.status, 401);
  r = await user.form("/login", { email: "priya@example.com", password: "secret-123" });
  assert.equal(loc(r), "/account");
});

test("admin logs in, normal user cannot open admin", async () => {
  const r = await admin.form("/login", { email: "admin@example.com", password: "admin-pass-123" });
  assert.equal(loc(r), "/admin");
  assert.equal((await admin("/admin")).status, 200);
  assert.equal((await user("/admin")).status, 403);
});

test("booking a fee-on-request service needs no payment", async () => {
  let r = await user("/account/book/numerology");
  assert.equal(r.status, 200);
  const page = await r.text();
  assert.match(page, /Send booking request/);

  r = await user.form("/account/book/numerology", { name: "Priya Sharma", phone: "9876543210", dob: "1996-04-12", tob: "06:45", pob: "Lucknow", gender: "Female", preferredMode: "whatsapp", concern: "Lucky number?", saveBirth: "on" }, "/account/book/numerology");
  assert.equal(r.status, 302);
  const b = await db.one("SELECT * FROM bookings WHERE service_name = 'Numerology'");
  assert.equal(b.status, "pending");
  assert.equal(b.payment_status, "not_required");
  const u = await db.one("SELECT * FROM users WHERE email = 'priya@example.com'");
  assert.equal(u.dob, "1996-04-12"); // birth details saved to profile
  assert.equal(u.pob, "Lucknow");

  // validation
  r = await user.form("/account/book/numerology", { name: "", phone: "x", dob: "", pob: "" }, "/account/book/numerology");
  assert.equal(r.status, 400);
  assert.match(await r.text(), /valid phone/);
});

test("admin sets a price; user books and pays with Razorpay", async () => {
  const kd = await db.one("SELECT * FROM services WHERE slug = 'kundli-dosh'");
  let r = await admin.form(`/admin/services/${kd.id}`, { name: "Kundli Dosh", slug: "kundli-dosh", icon: "☉", price: "2100", durationMins: "60", summary: kd.summary, description: kd.description, sortOrder: "0", active: "on", featured: "on" }, `/admin/services/${kd.id}`);
  assert.equal(loc(r), "/admin/services");
  assert.match(await (await fetch(base + "/services")).text(), /₹2,100/);

  r = await user.form("/account/book/kundli-dosh", { name: "Priya Sharma", phone: "9876543210", dob: "1996-04-12", tob: "06:45", pob: "Lucknow", preferredMode: "phone" }, "/account/book/kundli-dosh");
  assert.match(loc(r), /^\/account\/bookings\/\d+\?pay=1$/);
  const bookingId = Number(loc(r).match(/(\d+)\?/)[1]);
  const page = await (await user(`/account/bookings/${bookingId}?pay=1`)).text();
  assert.match(page, /Pay ₹2,100 securely/);
  assert.match(page, /checkout\.razorpay\.com/);

  // order: amount comes from the server
  r = await user.json("/api/payments/order", { bookingId }, `/account/bookings/${bookingId}`);
  let o = await r.json();
  assert.equal(o.ok, true);
  assert.equal(o.amount, 210000);
  assert.equal(o.key, "rzp_test_key");

  // forged signature is rejected
  r = await user.json("/api/payments/verify", { razorpay_order_id: o.orderId, razorpay_payment_id: "pay_FAKE", razorpay_signature: "0".repeat(64) }, `/account/bookings/${bookingId}`);
  assert.equal(r.status, 400);
  assert.equal((await db.one("SELECT status FROM payments WHERE order_id = $1", [o.orderId])).status, "failed");

  // retry with a genuine payment
  r = await user.json("/api/payments/order", { bookingId }, `/account/bookings/${bookingId}`);
  o = await r.json();
  r = await user.json("/api/payments/verify", { razorpay_order_id: o.orderId, razorpay_payment_id: "pay_OK1", razorpay_signature: sign(o.orderId, "pay_OK1") }, `/account/bookings/${bookingId}`);
  const v = await r.json();
  assert.equal(v.ok, true);
  assert.equal(v.redirect, `/account/bookings/${bookingId}`);

  const b = await db.one("SELECT * FROM bookings WHERE id = $1", [bookingId]);
  assert.equal(b.payment_status, "paid");
  assert.equal(b.status, "pending");
  const p = await db.one("SELECT * FROM payments WHERE order_id = $1", [o.orderId]);
  assert.equal(p.status, "paid");
  assert.equal(p.payment_id, "pay_OK1");

  // paid booking can't be paid again or cancelled online
  r = await user.json("/api/payments/order", { bookingId }, `/account/bookings/${bookingId}`);
  assert.equal(r.status, 400);
  const hist = await (await user("/account/bookings")).text();
  assert.match(hist, /pay_OK1/);
  assert.match(hist, /Kundli Dosh/);
});

test("webhook marks a payment paid even if the browser closed", async () => {
  const r0 = await user.form("/account/book/kundli-dosh", { name: "Priya", phone: "9876543210", dob: "1996-04-12", pob: "Lucknow" }, "/account/book/kundli-dosh");
  const bookingId = Number(loc(r0).match(/(\d+)\?/)[1]);
  const o = await (await user.json("/api/payments/order", { bookingId }, `/account/bookings/${bookingId}`)).json();
  const body = JSON.stringify({ event: "payment.captured", payload: { payment: { entity: { id: "pay_WH1", order_id: o.orderId } } } });
  const sig = crypto.createHmac("sha256", "whsec_e2e").update(body).digest("hex");
  const r = await fetch(base + "/api/payments/webhook", { method: "POST", headers: { "content-type": "application/json", "x-razorpay-signature": sig }, body });
  assert.equal(r.status, 200);
  assert.equal((await db.one("SELECT payment_status FROM bookings WHERE id = $1", [bookingId])).payment_status, "paid");
});

test("users only see their own bookings", async () => {
  const other = client(base);
  await other.form("/register", { name: "Ravi", email: "ravi@example.com", password: "ravi-pass-1" });
  const theirs = await db.one("SELECT id FROM bookings ORDER BY id LIMIT 1");
  assert.equal((await other(`/account/bookings/${theirs.id}`)).status, 404);
  const r = await other.json("/api/payments/order", { bookingId: theirs.id }, "/account");
  assert.equal(r.status, 404);
});

test("cancel an unpaid booking", async () => {
  await user.form("/account/book/marriage", { name: "Priya", phone: "9876543210", dob: "1996-04-12", pob: "Lucknow" }, "/account/book/marriage");
  const b = await db.one("SELECT id FROM bookings WHERE service_name = 'Marriage'");
  await user.form(`/account/bookings/${b.id}/cancel`, {}, `/account/bookings/${b.id}`);
  assert.equal((await db.one("SELECT status FROM bookings WHERE id = $1", [b.id])).status, "cancelled");
});

test("admin dashboard, bookings, payments", async () => {
  const dash = await (await admin("/admin")).text();
  assert.match(dash, /₹4,200/); // two paid Kundli Dosh payments
  let page = await (await admin("/admin/bookings?status=pending")).text();
  assert.match(page, /Numerology/);
  page = await (await admin("/admin/bookings?q=priya")).text();
  assert.match(page, /Priya/);
  page = await (await admin("/admin/bookings?q=" + encodeURIComponent("50%_off"))).text();
  assert.match(page, /No bookings found/);

  const b = await db.one("SELECT id FROM bookings WHERE service_name = 'Numerology'");
  const r = await admin.form(`/admin/bookings/${b.id}`, { status: "confirmed", paymentStatus: "not_required", scheduledAt: "2026-12-20T17:30", adminNotes: "Call on WhatsApp" }, `/admin/bookings/${b.id}`);
  assert.equal(loc(r), `/admin/bookings/${b.id}`);
  const row = await db.one("SELECT * FROM bookings WHERE id = $1", [b.id]);
  assert.equal(row.status, "confirmed");
  assert.equal(new Date(row.scheduled_at).toISOString(), "2026-12-20T12:00:00.000Z"); // 17:30 IST
  assert.match(await (await user(`/account/bookings/${b.id}`)).text(), /Confirmed/);

  page = await (await admin("/admin/payments")).text();
  assert.match(page, /pay_OK1/);
  assert.match(page, /₹4,200/);
  const ym = new Date().toISOString().slice(0, 7);
  assert.match(await (await admin(`/admin/payments?month=${ym}`)).text(), /pay_OK1/);
  assert.match(await (await admin(`/admin/payments?month=2020-01`)).text(), /No payments found/);
});

test("admin services: add, duplicate address, delete rules", async () => {
  let r = await admin.form("/admin/services/new", { name: "Vastu Consultation", price: "3100", durationMins: "60", icon: "⌂", active: "on" }, "/admin/services/new");
  assert.equal(loc(r), "/admin/services");
  assert.match(await (await fetch(base + "/services")).text(), /Vastu Consultation/);
  r = await admin.form("/admin/services/new", { name: "Vastu Consultation" }, "/admin/services/new");
  assert.equal(r.status, 400);

  const kd = await db.one("SELECT id FROM services WHERE slug = 'kundli-dosh'");
  await admin.form(`/admin/services/${kd.id}/delete`, {}, `/admin/services/${kd.id}`);
  assert.ok(await db.one("SELECT id FROM services WHERE id = $1", [kd.id]), "service with bookings is kept");
  const v = await db.one("SELECT id FROM services WHERE slug = 'vastu-consultation'");
  await admin.form(`/admin/services/${v.id}/delete`, {}, `/admin/services/${v.id}`);
  assert.equal(await db.one("SELECT id FROM services WHERE id = $1", [v.id]), null);
});

test("admin users: search and block", async () => {
  assert.match(await (await admin("/admin/users?q=ravi")).text(), /ravi@example.com/);
  const ravi = await db.one("SELECT id FROM users WHERE email = 'ravi@example.com'");
  assert.match(await (await admin(`/admin/users/${ravi.id}`)).text(), /Ravi/);
  await admin.form(`/admin/users/${ravi.id}`, { role: "user" }, `/admin/users/${ravi.id}`); // active unticked = blocked
  const r = await client(base).form("/login", { email: "ravi@example.com", password: "ravi-pass-1" });
  assert.equal(r.status, 401);
});

test("contact messages reach the admin", async () => {
  const visitor = client(base);
  const r = await visitor.form("/contact", { name: "Amit", phone: "9876500000", topic: "Payment", message: "Can I pay by UPI?" });
  assert.equal(loc(r), "/contact");
  let page = await (await admin("/admin/messages?status=new")).text();
  assert.match(page, /Can I pay by UPI\?/);
  const m = await db.one("SELECT id FROM messages");
  await admin.form(`/admin/messages/${m.id}`, { status: "replied" }, "/admin/messages");
  assert.equal((await db.one("SELECT status FROM messages")).status, "replied");
});

test("reviews appear only after approval", async () => {
  await user.form("/reviews", { rating: "5", text: "Very calm and clear guidance about my career." }, "/reviews");
  assert.doesNotMatch(await (await fetch(base + "/reviews")).text(), /calm and clear guidance/);
  const rv = await db.one("SELECT id FROM reviews");
  await admin.form(`/admin/reviews/${rv.id}`, { action: "approve" }, "/admin/reviews");
  assert.match(await (await fetch(base + "/reviews")).text(), /calm and clear guidance/);
  assert.match(await (await fetch(base + "/")).text(), /What clients say/);
});

test("profile and password change", async () => {
  let r = await user.form("/account/profile", { name: "Priya S", phone: "9876543210", dob: "1996-04-12", tob: "07:00", pob: "Kanpur", gender: "Female" }, "/account/profile");
  assert.equal(loc(r), "/account/profile");
  assert.equal((await db.one("SELECT pob FROM users WHERE email='priya@example.com'")).pob, "Kanpur");
  await user.form("/account/password", { current: "secret-123", password: "new-secret-456" }, "/account/profile");
  r = await client(base).form("/login", { email: "priya@example.com", password: "new-secret-456" });
  assert.equal(loc(r), "/account");
});
