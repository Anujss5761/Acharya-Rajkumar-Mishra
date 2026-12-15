// Adds the starter services and the admin account (from ADMIN_EMAIL / ADMIN_PASSWORD).
// The server also does this automatically on first start.
require("dotenv").config();
const mongoose = require("mongoose");
const { ensureServices, ensureAdmin } = require("../src/lib/seed");

(async () => {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(`Services added: ${await ensureServices()}`);
  const admin = await ensureAdmin();
  console.log(admin ? `Admin ready: ${admin.email}` : "Set ADMIN_EMAIL and ADMIN_PASSWORD (8+ chars) to create the admin.");
  await mongoose.disconnect();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
