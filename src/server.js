require("dotenv").config();
process.env.TZ = process.env.TZ || "Asia/Kolkata"; // monthly revenue and dates in India time

const session = require("express-session");
const PgSession = require("connect-pg-simple")(session);
const db = require("./db");
const { createApp } = require("./app");
const { ensureServices, ensureConsultTypes, ensureAdmin } = require("./lib/seed");

async function main() {
  if (!process.env.DATABASE_URL) {
    console.error("DATABASE_URL is not set. Add your Neon connection string (see README).");
    process.exit(1);
  }
  if (process.env.NODE_ENV === "production" && !process.env.SESSION_SECRET) {
    console.error("SESSION_SECRET must be set in production.");
    process.exit(1);
  }

  const pool = db.connect(process.env.DATABASE_URL);
  await db.query("SELECT 1");
  console.log("Database connected");
  await db.migrate();

  const added = await ensureServices();
  if (added) console.log(`Added ${added} starter services`);
  const types = await ensureConsultTypes();
  if (types) console.log(`Added ${types} consultation types (set their prices in Admin)`);
  const admin = await ensureAdmin();
  if (admin) console.log(`Admin account ready: ${admin.email}`);

  const app = createApp({
    sessionStore: new PgSession({ pool, tableName: "user_sessions", createTableIfMissing: true })
  });

  const port = process.env.PORT || 3000;
  app.listen(port, () => console.log(`Site running on http://localhost:${port}`));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
