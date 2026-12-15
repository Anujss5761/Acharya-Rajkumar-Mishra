// Shared test setup: in-memory Postgres (pg-mem) + a cookie-keeping HTTP client.
const { newDb } = require("pg-mem");
const db = require("../src/db");

async function memoryDb() {
  const mem = newDb();
  const { Pool } = mem.adapters.createPg();
  const pool = new Pool();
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
  go.reset = () => (jar = {});
  return go;
}

module.exports = { memoryDb, client };
