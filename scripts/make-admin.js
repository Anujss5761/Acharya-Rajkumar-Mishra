// Usage: npm run make-admin -- someone@example.com
// Gives an existing account admin access.
require("dotenv").config();
const mongoose = require("mongoose");
const { User } = require("../src/models");

(async () => {
  const email = (process.argv[2] || "").toLowerCase().trim();
  if (!email) {
    console.error("Usage: npm run make-admin -- email@example.com");
    process.exit(1);
  }
  await mongoose.connect(process.env.MONGODB_URI);
  const r = await User.updateOne({ email }, { $set: { role: "admin" } });
  console.log(r.matchedCount ? `${email} is now an admin.` : `No account found for ${email}. Register on the site first.`);
  await mongoose.disconnect();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
