const crypto = require("crypto");
const { Users } = require("../models");

/** Loads the logged-in user (if any) onto req.user and res.locals.currentUser. */
async function loadUser(req, res, next) {
  res.locals.currentUser = null;
  if (!req.session.userId) return next();
  try {
    const user = await Users.byId(req.session.userId);
    if (!user || !user.active) {
      delete req.session.userId;
      return next();
    }
    req.user = user;
    res.locals.currentUser = user;
    next();
  } catch (err) {
    next(err);
  }
}

function requireUser(req, res, next) {
  if (req.user) return next();
  req.session.returnTo = req.originalUrl;
  req.flash("info", "Please log in to continue.");
  return res.redirect("/login");
}

function requireAdmin(req, res, next) {
  if (req.user && req.user.role === "admin") return next();
  if (!req.user) {
    req.session.returnTo = req.originalUrl;
    return res.redirect("/login");
  }
  return res.status(403).render("pages/error", { title: "Not allowed", message: "This page is for administrators only." });
}

/** Session-based CSRF token for every POST/PUT/PATCH/DELETE. */
function csrf(req, res, next) {
  if (!req.session.csrfToken) req.session.csrfToken = crypto.randomBytes(24).toString("hex");
  res.locals.csrfToken = req.session.csrfToken;
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  // File-upload forms: the body is only read later by the upload handler, which calls
  // req.checkCsrf(). Only the booking form may send files.
  if (req.is("multipart/form-data")) {
    if (!MULTIPART_PATHS.some((rx) => rx.test(req.path))) return reject(req, res);
    req.checkCsrf = () => tokenMatches(req, req.body && req.body._csrf);
    return next();
  }
  if (tokenMatches(req, (req.body && req.body._csrf) || req.get("x-csrf-token"))) return next();
  return reject(req, res);
}

const MULTIPART_PATHS = [/^\/account\/book\/[^/]+$/, /^\/chat\/\d+\/upload$/];

function tokenMatches(req, sent) {
  const a = Buffer.from(String(sent || ""));
  const b = Buffer.from(String(req.session.csrfToken || ""));
  return a.length === b.length && a.length > 0 && crypto.timingSafeEqual(a, b);
}

function reject(req, res) {
  if (req.accepts(["html", "json"]) === "json" || req.is("application/json")) {
    return res.status(403).json({ ok: false, error: "Session expired. Please refresh the page." });
  }
  return res.status(403).render("pages/error", { title: "Session expired", message: "Please go back, refresh the page and try again." });
}

/** Minimal flash messages stored in the session. */
function flash(req, res, next) {
  req.flash = (type, text) => {
    req.session.flash = req.session.flash || [];
    req.session.flash.push({ type, text });
  };
  res.locals.flash = req.session.flash || [];
  delete req.session.flash;
  next();
}

module.exports = { loadUser, requireUser, requireAdmin, csrf, flash };
