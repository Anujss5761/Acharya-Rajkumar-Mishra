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
const { ensureServices, ensureConsultTypes, ensureAdmin } = require("../src/lib/seed");
const { createApp } = require("../src/app");

let server, base, user, admin;
let orderSeq = 0;
razorpay.createOrder = async ({ amountPaise }) => ({ id: `order_T${++orderSeq}`, amount: amountPaise, currency: "INR" });
const sign = (orderId, paymentId) => crypto.createHmac("sha256", process.env.RAZORPAY_KEY_SECRET).update(`${orderId}|${paymentId}`).digest("hex");
const loc = (r) => r.headers.get("location");
const sharp = require("sharp");
let JPG;
const palm = () => ({ data: JPG, name: "palm.jpg", type: "image/jpeg" });
const consultForm = (extra = {}) => ({
  name: "Priya Sharma", phone: "9876543210", email: "priya@example.com", gender: "Female",
  dob: "1996-04-12", tob: "06:45", pob: "Lucknow, Uttar Pradesh, India", city: "Kanpur",
  consultTypes: ["Career / Job", "Finance / Money"], concern: "When will my career become stable?",
  consultedBefore: "No", preferredMode: "whatsapp", declaration: "on", ...extra
});
const book = (go, slug, extra = {}, files = { leftHand: palm(), rightHand: palm() }) =>
  go.multipart(`/account/book/${slug}`, consultForm(extra), files, `/account/book/${slug}`);

test.before(async () => {
  JPG = await sharp({ create: { width: 3000, height: 2000, channels: 3, background: "#c98a5a" } }).jpeg({ quality: 95 }).toBuffer();
  await memoryDb();
  assert.equal(await ensureServices(), 12);
  assert.equal(await ensureConsultTypes(), 11);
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

test("consultation form: all sections, uploads, saved details", async () => {
  let r = await user("/account/book/numerology");
  assert.equal(r.status, 200);
  const page = await r.text();
  assert.match(page, /Guru Jii Astrology Consultation Form/);
  assert.match(page, /enctype="multipart\/form-data"/);
  for (const s of ["Personal details", "Birth details", "Kundli &amp; palm images", "Problem / consultation details", "Final confirmation", "Foreign Travel", "Spiritual Guidance"]) assert.ok(page.includes(s), s);

  const pdf = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF");
  r = await book(user, "numerology", { saveBirth: "on" }, { kundli: { data: pdf, name: "my kundli.pdf", type: "application/pdf" }, leftHand: palm(), rightHand: palm(), photo: palm() });
  assert.equal(r.status, 302, await r.text().catch(() => ""));
  const id = Number(loc(r).match(/bookings\/(\d+)/)[1]);
  const b = await db.one("SELECT * FROM bookings WHERE id = $1", [id]);
  assert.equal(b.status, "pending");
  assert.equal(b.payment_status, "not_required");
  assert.equal(b.d_city, "Kanpur");
  assert.equal(b.consult_types, "Career / Job|Finance / Money");
  assert.equal(b.consulted_before, "No");
  assert.equal(b.preferred_mode, "whatsapp");
  assert.equal(b.declaration, true);

  const files = await db.many("SELECT id, kind, mime, size FROM booking_files WHERE booking_id = $1 ORDER BY id", [id]);
  assert.deepEqual(files.map((f) => f.kind), ["kundli", "leftHand", "rightHand", "photo"]);
  assert.equal(files[0].mime, "application/pdf");
  assert.equal(files[1].mime, "image/jpeg");
  assert.ok(files[1].size < JPG.length / 3, "photos are compressed");
  const meta = await sharp((await db.one("SELECT data FROM booking_files WHERE id = $1", [files[1].id])).data).metadata();
  assert.equal(meta.width, 1600);

  // user sees answers and can open their files
  const detail = await (await user(`/account/bookings/${id}`)).text();
  for (const s of ["Kanpur", "Career / Job", "Left hand", "Right hand", "Previous kundli"]) assert.ok(detail.includes(s), s);
  const img = await user(`/account/bookings/${id}/files/${files[1].id}`);
  assert.equal(img.status, 200);
  assert.equal(img.headers.get("content-type"), "image/jpeg");
  assert.equal((await sharp(Buffer.from(await img.arrayBuffer())).metadata()).format, "jpeg");
  const pdfRes = await user(`/account/bookings/${id}/files/${files[0].id}`);
  assert.equal(pdfRes.headers.get("content-type"), "application/pdf");
  assert.ok(Buffer.from(await pdfRes.arrayBuffer()).equals(pdf), "PDF comes back byte-for-byte");

  const u = await db.one("SELECT * FROM users WHERE email = 'priya@example.com'");
  assert.equal(u.city, "Kanpur");
  assert.equal(u.pob, "Lucknow, Uttar Pradesh, India");
});

test("consultation form: required fields, declaration and file checks", async () => {
  const before = (await db.one("SELECT COUNT(*) AS n FROM bookings")).n;
  let r = await user.multipart("/account/book/numerology", { name: "", phone: "x", email: "bad" }, {}, "/account/book/numerology");
  assert.equal(r.status, 400);
  const html = await r.text();
  for (const s of ["valid mobile", "valid email", "select your gender", "time of birth", "current city", "at least one consultation type", "describe your problem", "consulted an astrologer", "how you&#39;d like", "tick the declaration", "left hand image", "right hand image"]) assert.ok(html.includes(s), s);
  assert.match(html, /choose your images again/);

  r = await book(user, "numerology", { declaration: "" });
  assert.equal(r.status, 400);
  r = await book(user, "numerology", { consultTypes: ["Not a real type"] });
  assert.equal(r.status, 400);
  // a text file renamed to .jpg is rejected
  r = await book(user, "numerology", {}, { leftHand: { data: Buffer.from("hello world, not an image"), name: "x.jpg", type: "image/jpeg" }, rightHand: palm() });
  assert.equal(r.status, 400);
  assert.match(await r.text(), /please upload a photo/);
  // PDF not allowed for palm photos
  r = await book(user, "numerology", {}, { leftHand: { data: Buffer.from("%PDF-1.4 xx"), name: "a.pdf", type: "application/pdf" }, rightHand: palm() });
  assert.equal(r.status, 400);
  // iPhone HEIC gets a clear message
  const heic = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypheic"), Buffer.alloc(20)]);
  r = await book(user, "numerology", {}, { leftHand: { data: heic, name: "IMG_1.HEIC", type: "image/heic" }, rightHand: palm() });
  assert.match(await r.text(), /Most Compatible/);
  // over 10 MB
  r = await book(user, "numerology", {}, { leftHand: { data: Buffer.alloc(11 * 1024 * 1024, 1), name: "big.jpg", type: "image/jpeg" }, rightHand: palm() });
  assert.equal(r.status, 400);
  assert.match(await r.text(), /larger than 10 MB/);
  assert.equal((await db.one("SELECT COUNT(*) AS n FROM bookings")).n, before, "nothing saved on errors");
});

test("upload form is protected against cross-site posts", async () => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(consultForm())) for (const one of [].concat(v)) fd.append(k, one);
  fd.append("_csrf", "0".repeat(48));
  const r = await user("/account/book/numerology", { method: "POST", body: fd });
  assert.equal(r.status, 403);
  // multipart is refused on any other form
  const fd2 = new FormData();
  fd2.append("_csrf", await user.token("/account"));
  assert.equal((await user("/logout", { method: "POST", body: fd2 })).status, 403);
});

test("files are private to the owner and admins", async () => {
  const f = await db.one("SELECT id, booking_id FROM booking_files ORDER BY id LIMIT 1");
  const stranger = client(base);
  await stranger.form("/register", { name: "Mohan", email: "mohan@example.com", password: "mohan-pass-1" });
  assert.equal((await stranger(`/account/bookings/${f.booking_id}/files/${f.id}`)).status, 404);
  assert.equal(loc(await fetch(base + `/account/bookings/${f.booking_id}/files/${f.id}`, { redirect: "manual" })), "/login");
  const r = await admin(`/admin/bookings/${f.booking_id}/files/${f.id}`);
  assert.equal(r.status, 200);
  const page = await (await admin(`/admin/bookings/${f.booking_id}`)).text();
  for (const s of ["Kanpur", "Finance / Money", "Consulted before", "Confirmed by client", "Right hand"]) assert.ok(page.includes(s), s);
});

test("admin sets type prices; fee is the sum of ticked types; user pays", async () => {
  // admin sets prices for three types
  const types = await db.many("SELECT * FROM consult_types ORDER BY id");
  assert.equal(types.length, 11);
  const fields = {};
  const priceOf = { "Marriage / Relationship": 1100, "Career / Job": 1500, "Health": 800 };
  for (const ct of types) {
    fields[`name_${ct.id}`] = ct.name;
    fields[`price_${ct.id}`] = String(priceOf[ct.name] || 0);
    fields[`active_${ct.id}`] = "on";
    fields[`sort_${ct.id}`] = String(ct.sort_order);
  }
  let r = await admin.form("/admin/consult-types", fields, "/admin/consult-types");
  assert.equal(loc(r), "/admin/consult-types");
  assert.match(await (await admin("/admin/consult-types")).text(), /Prices saved/);
  // a normal user can't change prices
  assert.equal((await user.form("/admin/consult-types", fields, "/account")).status, 403);

  // public pages show "From" the cheapest priced type and the fee list
  const svc = await (await fetch(base + "/services")).text();
  assert.match(svc, /From<\/small> ₹800/);
  assert.match(svc, /Fees by consultation type/);

  // the form shows each price
  const form = await (await user("/account/book/kundli-dosh")).text();
  assert.match(form, /data-price="1500"/);
  assert.match(form, /₹1,100/);

  // ticking Career + Health = ₹2,300; tampered extra fields are ignored
  r = await book(user, "kundli-dosh", { consultTypes: ["Career / Job", "Health", "Not a real type"], price: "1", total: "1" });
  assert.match(loc(r), /^\/account\/bookings\/\d+\?pay=1$/);
  const bookingId = Number(loc(r).match(/(\d+)\?/)[1]);
  const row = await db.one("SELECT price, consult_types, consult_items FROM bookings WHERE id = $1", [bookingId]);
  assert.equal(row.price, 2300);
  assert.equal(row.consult_types, "Career / Job|Health");
  assert.deepEqual(JSON.parse(row.consult_items), [{ name: "Career / Job", price: 1500 }, { name: "Health", price: 800 }]);
  const page = await (await user(`/account/bookings/${bookingId}?pay=1`)).text();
  assert.match(page, /Pay ₹2,300 securely/);
  assert.match(page, /Fee breakdown/);
  assert.match(page, /checkout\.razorpay\.com/);

  // three types = ₹3,400
  r = await book(user, "kundli-dosh", { consultTypes: ["Career / Job", "Health", "Marriage / Relationship"] });
  const id3 = Number(loc(r).match(/(\d+)\?/)[1]);
  assert.equal((await db.one("SELECT price FROM bookings WHERE id = $1", [id3])).price, 3400);

  // only ₹0 types = fee on request, no payment step
  r = await book(user, "kundli-dosh", { consultTypes: ["Education", "Property"] });
  assert.doesNotMatch(loc(r), /pay=1/);
  const free = await db.one("SELECT price, status, payment_status FROM bookings WHERE id = $1", [Number(loc(r).match(/bookings\/(\d+)/)[1])]);
  assert.deepEqual([free.price, free.status, free.payment_status], [0, "pending", "not_required"]);

  // order: amount comes from the server
  r = await user.json("/api/payments/order", { bookingId }, `/account/bookings/${bookingId}`);
  let o = await r.json();
  assert.equal(o.ok, true);
  assert.equal(o.amount, 230000);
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
  const r0 = await book(user, "kundli-dosh");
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
  await book(user, "marriage");
  const b = await db.one("SELECT id FROM bookings WHERE service_name = 'Marriage'");
  await user.form(`/account/bookings/${b.id}/cancel`, {}, `/account/bookings/${b.id}`);
  assert.equal((await db.one("SELECT status FROM bookings WHERE id = $1", [b.id])).status, "cancelled");
});

test("admin dashboard, bookings, payments", async () => {
  const dash = await (await admin("/admin")).text();
  assert.match(dash, /₹3,800/); // ₹2,300 + ₹1,500 paid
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
  assert.match(page, /₹3,800/);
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
  let r = await user.form("/account/profile", { name: "Priya S", phone: "9876543210", dob: "1996-04-12", tob: "07:00", pob: "Kanpur", city: "Lucknow", gender: "Female" }, "/account/profile");
  assert.equal(loc(r), "/account/profile");
  const prof = await db.one("SELECT pob, city FROM users WHERE email='priya@example.com'");
  assert.equal(prof.pob, "Kanpur");
  assert.equal(prof.city, "Lucknow");
  await user.form("/account/password", { current: "secret-123", password: "new-secret-456" }, "/account/profile");
  r = await client(base).form("/login", { email: "priya@example.com", password: "new-secret-456" });
  assert.equal(loc(r), "/account");
});
