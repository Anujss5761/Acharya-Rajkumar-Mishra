// Installable app (PWA) + Android verification file.
const test = require("node:test");
const assert = require("node:assert");
const { createApp } = require("../src/app");

let server, base;
test.before(async () => {
  process.env.ANDROID_PACKAGE = "com.acharyarajkumarmishra.app";
  process.env.ANDROID_SHA256 = "aa:bb:cc:dd:ee:ff:00:11:22:33:44:55:66:77:88:99:aa:bb:cc:dd:ee:ff:00:11:22:33:44:55:66:77:88:99, not-a-print";
  const app = createApp();
  await new Promise((r) => (server = app.listen(0, r)));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

test("manifest is valid and its icons exist", async () => {
  const r = await fetch(base + "/manifest.webmanifest");
  assert.equal(r.status, 200);
  const m = JSON.parse(await r.text());
  assert.equal(m.display, "standalone");
  assert.ok(m.icons.some((i) => i.sizes === "512x512" && i.purpose === "maskable"));
  for (const i of m.icons) assert.equal((await fetch(base + i.src)).status, 200, i.src);
});

test("service worker is served uncached; offline page exists", async () => {
  const sw = await fetch(base + "/sw.js");
  assert.equal(sw.status, 200);
  assert.equal(sw.headers.get("cache-control"), "no-cache");
  assert.match(sw.headers.get("content-type"), /javascript/);
  assert.equal((await fetch(base + "/offline.html")).status, 200);
});

test("pages link the manifest", async () => {
  const html = await (await fetch(base + "/login")).text();
  assert.match(html, /rel="manifest" href="\/manifest.webmanifest"/);
  assert.match(html, /name="theme-color"/);
});

test("assetlinks.json lists the app and only valid fingerprints", async () => {
  const r = await fetch(base + "/.well-known/assetlinks.json");
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j[0].target.package_name, "com.acharyarajkumarmishra.app");
  assert.deepEqual(j[0].target.sha256_cert_fingerprints, ["AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99"]);
});
