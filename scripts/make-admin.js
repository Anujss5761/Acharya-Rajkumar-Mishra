// Usage: npm run make-admin -- someone@example.com
// Gives an existing account admin access.
require("dotenv").config();
const db = require("../src/db");

(async () => {
  const email = (process.argv[2] || "").toLowerCase().trim();
  if (!email) {
    console.error("Usage: npm run make-admin -- email@example.com");
    process.exit(1);
  }
  const pool = db.connect();
  const r = await db.query("UPDATE users SET role = 'admin' WHERE email = $1", [email]);
  console.log(r.rowCount ? `${email} is now an admin.` : `No account found for ${email}. Register on the site first.`);
  await pool.end();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
