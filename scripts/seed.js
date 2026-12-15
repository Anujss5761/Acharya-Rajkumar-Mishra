// Creates the tables, starter services and the admin account (from ADMIN_EMAIL / ADMIN_PASSWORD).
// The server also does this automatically on every start.
require("dotenv").config();
const db = require("../src/db");
const { ensureServices, ensureConsultTypes, ensureAdmin } = require("../src/lib/seed");

(async () => {
  const pool = db.connect();
  await db.migrate();
  console.log(`Services added: ${await ensureServices()}`);
  console.log(`Consultation types added: ${await ensureConsultTypes()}`);
  const admin = await ensureAdmin();
  console.log(admin ? `Admin ready: ${admin.email}` : "Set ADMIN_EMAIL and ADMIN_PASSWORD (8+ chars) to create the admin.");
  await pool.end();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
