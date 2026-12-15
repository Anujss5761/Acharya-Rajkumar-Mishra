const express = require("express");
const bcrypt = require("bcryptjs");
const rateLimit = require("express-rate-limit");
const { User } = require("../models");
const { str, isEmail, isPhone } = require("../lib/helpers");

const router = express.Router();
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: true, legacyHeaders: false });

function safeReturnTo(url) {
  return typeof url === "string" && url.startsWith("/") && !url.startsWith("//") ? url : null;
}

function startSession(req, user, cb) {
  const returnTo = safeReturnTo(req.session.returnTo);
  // New session id on login (prevents session fixation)
  req.session.regenerate((err) => {
    if (err) return cb(err);
    req.session.userId = String(user._id);
    cb(null, returnTo || (user.role === "admin" ? "/admin" : "/account"));
  });
}

router.get("/register", (req, res) => {
  if (req.user) return res.redirect("/account");
  res.render("pages/register", { title: "Create account", form: {} });
});

router.post("/register", authLimiter, async (req, res, next) => {
  try {
    const form = {
      name: str(req.body.name, 80),
      email: str(req.body.email, 120).toLowerCase(),
      phone: str(req.body.phone, 20)
    };
    const password = String(req.body.password || "");
    const errors = [];
    if (!form.name) errors.push("Please enter your name.");
    if (!isEmail(form.email)) errors.push("Please enter a valid email.");
    if (form.phone && !isPhone(form.phone)) errors.push("Please enter a valid phone number.");
    if (password.length < 8) errors.push("Password must be at least 8 characters.");
    if (!errors.length && (await User.exists({ email: form.email }))) {
      errors.push("An account with this email already exists. Please log in.");
    }
    if (errors.length) return res.status(400).render("pages/register", { title: "Create account", form, errors });

    const user = await User.create({ ...form, passwordHash: await bcrypt.hash(password, 12) });
    startSession(req, user, (err, to) => {
      if (err) return next(err);
      req.flash("success", `Welcome, ${user.name}! Your account is ready.`);
      res.redirect(to);
    });
  } catch (e) {
    next(e);
  }
});

router.get("/login", (req, res) => {
  if (req.user) return res.redirect(req.user.role === "admin" ? "/admin" : "/account");
  res.render("pages/login", { title: "Log in", form: {} });
});

router.post("/login", authLimiter, async (req, res, next) => {
  try {
    const email = str(req.body.email, 120).toLowerCase();
    const password = String(req.body.password || "");
    const user = await User.findOne({ email });
    const ok = user && user.active && (await bcrypt.compare(password, user.passwordHash));
    if (!ok) {
      return res.status(401).render("pages/login", {
        title: "Log in",
        form: { email },
        errors: ["Incorrect email or password."]
      });
    }
    user.lastLoginAt = new Date();
    await user.save();
    startSession(req, user, (err, to) => {
      if (err) return next(err);
      res.redirect(to);
    });
  } catch (e) {
    next(e);
  }
});

router.post("/logout", (req, res, next) => {
  req.session.destroy((err) => {
    if (err) return next(err);
    res.clearCookie("arm.sid");
    res.redirect("/");
  });
});

module.exports = router;
