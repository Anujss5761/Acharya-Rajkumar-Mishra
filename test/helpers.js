// Shared test setup: in-memory Postgres (pg-mem) + a cookie-keeping HTTP client.
const { newDb } = require("pg-mem");
const db = require("../src/db");

async function memoryDb() {
  const mem = newDb();
  const { Pool } = mem.adapters.createPg();
  const pool = new Pool();
  // pg-mem stores binary (BYTEA) parameters as UTF-8 text, which corrupts files. Real Postgres
  // (Neon) does not. Test-only shim: round-trip Buffers through base64 so tests see real bytes.
  const raw = pool.query.bind(pool);
  const MARK = "b64:";
  pool.query = async (text, params) => {
    const enc = Array.isArray(params) ? params.map((p) => (Buffer.isBuffer(p) ? MARK + p.toString("base64") : p)) : params;
    const res = await raw(text, enc);
    for (const row of res.rows || []) {
      for (const [k, v] of Object.entries(row)) {
        if (Buffer.isBuffer(v) && v.slice(0, 4).toString() === MARK) row[k] = Buffer.from(v.slice(4).toString(), "base64");
      }
    }
    return res;
  };
  db.setPool(pool);
  await db.migrate();
  return { mem, pool };
}

function client(base) {
  let jar = {};
  const go = async (path, opts = {}) => {
    const cookie = Object.entries(jar).map(([k, v]) => `${k}=${v}`).join("; ");
    const res = await fetch(base + path, { redirect: "manual", ...opts, headers: { ...(opts.headers || {}), cookie } });
    for (const c of res.headers.getSetCookie()) {
      const [kv] = c.split(";");
      const i = kv.indexOf("=");
      jar[kv.slice(0, i)] = kv.slice(i + 1);
    }
    return res;
  };
  go.token = async (path = "/login") => ((await (await go(path)).text()).match(/name="_csrf" value="([a-f0-9]+)"/) || [])[1];
  go.form = async (path, fields, tokenPage) => {
    const _csrf = await go.token(tokenPage || path);
    return go(path, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ _csrf, ...fields }) });
  };
  go.json = async (path, body, tokenPage = "/account") => {
    const t = await go.token(tokenPage).catch(() => null);
    const html = await (await go(tokenPage)).text();
    const meta = (html.match(/name="csrf-token" content="([a-f0-9]+)"/) || [])[1] || t;
    return go(path, { method: "POST", headers: { "content-type": "application/json", "x-csrf-token": meta }, body: JSON.stringify(body) });
  };
  // multipart form (file uploads). files: { field: { data: Buffer, name, type } }
  go.multipart = async (path, fields, files = {}, tokenPage) => {
    const fd = new FormData();
    fd.append("_csrf", await go.token(tokenPage || path));
    for (const [k, v] of Object.entries(fields)) for (const one of [].concat(v)) fd.append(k, one);
    for (const [k, f] of Object.entries(files)) fd.append(k, new Blob([f.data], { type: f.type || "application/octet-stream" }), f.name || k);
    return go(path, { method: "POST", body: fd });
  };
  go.cookie = () => Object.entries(jar).map(([k, v]) => `${k}=${v}`).join("; ");
  go.reset = () => (jar = {});
  return go;
}

module.exports = { memoryDb, client };
