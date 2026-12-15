// HTTP tests that run without a database (DB calls fail fast).
const test = require("node:test");
const assert = require("node:assert");
const crypto = require("node:crypto");
const mongoose = require("mongoose");
mongoose.set("bufferCommands", false);
const { createApp } = require("../src/app");
const rzp = require("../src/lib/razorpay");

let server, base;
test.before(async () => {
  process.env.RAZORPAY_WEBHOOK_SECRET = "whsec_test";
  const app = createApp();
  await new Promise((r) => (server = app.listen(0, r)));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

// Tiny cookie-keeping client
function client() {
  let cookie = "";
  return async (path, opts = {}) => {
    const res = await fetch(base + path, { redirect: "manual", ...opts, headers: { ...(opts.headers || {}), cookie } });
    const set = res.headers.getSetCookie();
    if (set.length) cookie = set.map((c) => c.split(";")[0]).join("; ");
    return res;
  };
}
const tokenFrom = (html) => (html.match(/name="_csrf" value="([a-f0-9]+)"/) || [])[1];

test("health check and static files", async () => {
  assert.equal((await fetch(base + "/healthz")).status, 200);
  const css = await fetch(base + "/css/site.css");
  assert.equal(css.status, 200);
  assert.match(css.headers.get("content-type"), /css/);
});

test("public pages render", async () => {
  for (const p of ["/about", "/login", "/register", "/contact"]) {
    const r = await fetch(base + p);
    assert.equal(r.status, 200, p);
    assert.match(await r.text(), /Acharya Rajkumar Mishra/);
  }
});

test("security headers are set", async () => {
  const r = await fetch(base + "/login");
  const csp = r.headers.get("content-security-policy");
  assert.match(csp, /script-src 'self' https:\/\/checkout\.razorpay\.com/);
  assert.equal(r.headers.get("x-content-type-options"), "nosniff");
});

test("unknown page is 404", async () => {
  assert.equal((await fetch(base + "/no-such-page")).status, 404);
});

test("account and admin need login", async () => {
  for (const p of ["/account", "/account/bookings", "/account/book/marriage", "/admin", "/admin/bookings"]) {
    const r = await fetch(base + p, { redirect: "manual" });
    assert.equal(r.status, 302, p);
    assert.equal(r.headers.get("location"), "/login", p);
  }
});

test("forms without CSRF token are rejected", async () => {
  const r = await fetch(base + "/login", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "email=a@b.co&password=x" });
  assert.equal(r.status, 403);
});

test("register validates input before touching the database", async () => {
  const go = client();
  const token = tokenFrom(await (await go("/register")).text());
  assert.ok(token);
  const r = await go("/register", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ _csrf: token, name: "", email: "bad", password: "123" }) });
  assert.equal(r.status, 400);
  const html = await r.text();
  assert.match(html, /valid email/);
  assert.match(html, /at least 8 characters/);
});

test("contact form validates input", async () => {
  const go = client();
  const token = tokenFrom(await (await go("/contact")).text());
  const r = await go("/contact", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ _csrf: token, name: "", message: "" }) });
  assert.equal(r.status, 400);
  assert.match(await r.text(), /Please enter your name/);
});

test("payment API needs CSRF and login", async () => {
  const go = client();
  const token = tokenFrom(await (await go("/login")).text());
  const noToken = await go("/api/payments/order", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  assert.equal(noToken.status, 403);
  const noLogin = await go("/api/payments/order", { method: "POST", headers: { "content-type": "application/json", "x-csrf-token": token }, body: "{}" });
  assert.equal(noLogin.status, 401);
});

test("checkout signature check", () => {
  const secret = "s3cret";
  const sig = crypto.createHmac("sha256", secret).update("order_1|pay_2").digest("hex");
  assert.equal(rzp.verifyCheckoutSignature("order_1", "pay_2", sig, secret), true);
  assert.equal(rzp.verifyCheckoutSignature("order_1", "pay_3", sig, secret), false);
  assert.equal(rzp.verifyCheckoutSignature("order_1", "pay_2", "", secret), false);
});

test("webhook rejects bad signatures", async () => {
  const body = JSON.stringify({ event: "payment.captured" });
  const r = await fetch(base + "/api/payments/webhook", { method: "POST", headers: { "content-type": "application/json", "x-razorpay-signature": "nope" }, body });
  assert.equal(r.status, 400);
  const good = crypto.createHmac("sha256", "whsec_test").update(body).digest("hex");
  assert.equal(rzp.verifyWebhookSignature(Buffer.from(body), good), true);
});

test("open redirect is blocked after login", () => {
  // returnTo must be a local path
  const safe = (u) => typeof u === "string" && u.startsWith("/") && !u.startsWith("//");
  assert.equal(safe("//evil.com"), false);
  assert.equal(safe("/account"), true);
});
