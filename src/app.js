const path = require("path");
const express = require("express");
const session = require("express-session");
const helmet = require("helmet");
const compression = require("compression");

const { loadUser, csrf, flash } = require("./middleware/auth");
const helpers = require("./lib/helpers");

/**
 * Builds the Express app. `sessionStore` is injected so tests can use the memory store.
 */
// Changes on every deploy so browsers and the app never use an old stylesheet or script.
const ASSET_VERSION = (process.env.RENDER_GIT_COMMIT || String(Date.now())).slice(0, 10);
const asset = (p) => `${p}?v=${ASSET_VERSION}`;

function createApp({ sessionStore } = {}) {
  const app = express();
  const isProd = process.env.NODE_ENV === "production";

  app.set("view engine", "ejs");
  app.set("views", path.join(__dirname, "..", "views"));
  if (isProd) app.set("trust proxy", 1); // Render sits behind a proxy

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'", "https://checkout.razorpay.com"],
          styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
          fontSrc: ["'self'", "https://fonts.gstatic.com"],
          imgSrc: ["'self'", "data:", "blob:", "https:"],
          mediaSrc: ["'self'", "blob:"],
          frameSrc: ["https://api.razorpay.com", "https://checkout.razorpay.com"],
          connectSrc: ["'self'", (req) => `${isProd ? "wss" : "ws"}://${req.headers.host}`, "https://api.razorpay.com", "https://lumberjack.razorpay.com"],
          formAction: ["'self'"],
          upgradeInsecureRequests: isProd ? [] : null
        }
      },
      crossOriginEmbedderPolicy: false
    })
  );
  app.use(compression());

  // Installable app: the service worker must always be re-checked so updates reach phones quickly.
  app.get("/sw.js", (req, res) => {
    res.set("Cache-Control", "no-cache");
    res.sendFile(path.join(__dirname, "..", "public", "sw.js"));
  });

  // Android app (Trusted Web Activity) verification. Set ANDROID_PACKAGE and ANDROID_SHA256
  // on Render; several fingerprints can be comma-separated (e.g. upload key + Play signing key).
  app.get("/.well-known/assetlinks.json", (req, res) => {
    const pkg = (process.env.ANDROID_PACKAGE || "").trim();
    const prints = (process.env.ANDROID_SHA256 || "")
      .split(",")
      .map((s) => s.trim().toUpperCase())
      .filter((s) => /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(s));
    const body = pkg && prints.length
      ? [{ relation: ["delegate_permission/common.handle_all_urls"], target: { namespace: "android_app", package_name: pkg, sha256_cert_fingerprints: prints } }]
      : [];
    res.type("application/json").send(JSON.stringify(body));
  });

  app.use(express.static(path.join(__dirname, "..", "public"), { maxAge: isProd ? "7d" : 0 }));

  // Razorpay webhook needs the raw body for signature checks, so it is mounted before the parsers.
  app.use("/api/payments/webhook", express.raw({ type: "application/json", limit: "1mb" }), require("./routes/webhook"));

  app.use(express.urlencoded({ extended: false, limit: "100kb" }));
  app.use(express.json({ limit: "100kb" }));

  const sessionMiddleware = session({
    name: "arm.sid",
    secret: process.env.SESSION_SECRET || "dev-only-secret-change-me",
    resave: false,
    saveUninitialized: false,
    store: sessionStore,
    cookie: { httpOnly: true, sameSite: "lax", secure: isProd, maxAge: 1000 * 60 * 60 * 24 * 14 }
  });
  app.locals.sessionMiddleware = sessionMiddleware; // shared with the real-time server
  app.use(sessionMiddleware);

  app.use(flash);
  app.use(loadUser);

  app.use((req, res, next) => {
    Object.assign(res.locals, helpers, {
      asset,
      unreadChats: 0,
      path: req.path,
      query: req.query,
      site: {
        name: "Acharya Rajkumar Mishra",
        phone: process.env.SITE_PHONE || "+91 90448 80666",
        whatsapp: process.env.SITE_WHATSAPP || "919044880666",
        email: process.env.SITE_EMAIL || "hello@acharyarajkumarmishra.com",
        city: process.env.SITE_CITY || "Kanpur, Uttar Pradesh",
        since: 2010
      },
      razorpayKeyId: process.env.RAZORPAY_KEY_ID || ""
    });
    next();
  });
  app.use(csrf);

  // Unread chat messages for the header / admin menu badge
  app.use(async (req, res, next) => {
    res.locals.unreadChats = 0;
    if (!req.user || req.method !== "GET" || req.path.startsWith("/api/") || req.path.includes("/files/")) return next();
    try {
      const { Chat } = require("./models");
      res.locals.unreadChats = req.user.role === "admin" ? await Chat.unreadForAdmin() : (await Chat.unreadForUser(req.user._id)).total;
    } catch {
      /* badge is optional */
    }
    next();
  });

  app.get("/healthz", (req, res) => res.send("ok"));

  app.use("/", require("./routes/public"));
  app.use("/", require("./routes/chat"));
  app.use("/", require("./routes/auth"));
  app.use("/account", require("./routes/account"));
  app.use("/api/payments", require("./routes/payments"));
  app.use("/admin", require("./routes/admin"));

  app.use((req, res) => res.status(404).render("pages/error", { title: "Page not found", message: "The page you are looking for doesn't exist." }));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    console.error(err);
    if (req.path.startsWith("/api/")) return res.status(500).json({ ok: false, error: "Something went wrong" });
    res.status(500).render("pages/error", { title: "Something went wrong", message: "Please try again in a moment." });
  });

  return app;
}

module.exports = { createApp };
