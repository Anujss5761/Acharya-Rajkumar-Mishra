require("dotenv").config();
process.env.TZ = process.env.TZ || "Asia/Kolkata"; // monthly revenue and dates in India time
const mongoose = require("mongoose");
const MongoStore = require("connect-mongo");
const { createApp } = require("./app");
const { ensureServices, ensureAdmin } = require("./lib/seed");

async function main() {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.error("MONGODB_URI is not set. Copy .env.example to .env and fill it in.");
    process.exit(1);
  }
  if (process.env.NODE_ENV === "production" && !process.env.SESSION_SECRET) {
    console.error("SESSION_SECRET must be set in production.");
    process.exit(1);
  }

  await mongoose.connect(uri);
  console.log("MongoDB connected");

  const added = await ensureServices();
  if (added) console.log(`Added ${added} starter services`);
  const admin = await ensureAdmin();
  if (admin) console.log(`Admin account ready: ${admin.email}`);

  const app = createApp({
    sessionStore: MongoStore.create({ client: mongoose.connection.getClient(), ttl: 60 * 60 * 24 * 14 })
  });

  const port = process.env.PORT || 3000;
  app.listen(port, () => console.log(`Site running on http://localhost:${port}`));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
