const express = require("express");
const rateLimit = require("express-rate-limit");
const { Service, Review, Message } = require("../models");
const { str, isEmail, isPhone } = require("../lib/helpers");

const router = express.Router();
const formLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false });

router.get("/", async (req, res, next) => {
  try {
    const [services, reviews] = await Promise.all([
      Service.find({ active: true }).sort({ featured: -1, sortOrder: 1 }).limit(8).lean(),
      Review.find({ approved: true }).sort({ createdAt: -1 }).limit(6).lean()
    ]);
    res.render("pages/home", { title: "Vedic Astrologer in Kanpur", services, reviews });
  } catch (e) {
    next(e);
  }
});

router.get("/about", (req, res) => res.render("pages/about", { title: "About Acharya ji" }));

router.get("/services", async (req, res, next) => {
  try {
    const services = await Service.find({ active: true }).sort({ sortOrder: 1 }).lean();
    res.render("pages/services", { title: "Services & Fees", services });
  } catch (e) {
    next(e);
  }
});

router.get("/services/:slug", async (req, res, next) => {
  try {
    const service = await Service.findOne({ slug: req.params.slug, active: true }).lean();
    if (!service) return next();
    res.render("pages/service", { title: service.name, service });
  } catch (e) {
    next(e);
  }
});

router.get("/contact", (req, res) => res.render("pages/contact", { title: "Contact", form: {} }));

router.post("/contact", formLimiter, async (req, res, next) => {
  try {
    const form = {
      name: str(req.body.name, 80),
      email: str(req.body.email, 120).toLowerCase(),
      phone: str(req.body.phone, 20),
      topic: str(req.body.topic, 80),
      message: str(req.body.message, 2000)
    };
    const errors = [];
    if (!form.name) errors.push("Please enter your name.");
    if (!form.email && !form.phone) errors.push("Please give an email or phone number.");
    if (form.email && !isEmail(form.email)) errors.push("Please enter a valid email.");
    if (form.phone && !isPhone(form.phone)) errors.push("Please enter a valid phone number.");
    if (!form.message) errors.push("Please write your message.");
    if (errors.length) return res.status(400).render("pages/contact", { title: "Contact", form, errors });

    await Message.create(form);
    req.flash("success", "Thank you! Your message has been sent. We'll get back to you soon.");
    res.redirect("/contact");
  } catch (e) {
    next(e);
  }
});

router.get("/reviews", async (req, res, next) => {
  try {
    const reviews = await Review.find({ approved: true }).sort({ createdAt: -1 }).lean();
    res.render("pages/reviews", { title: "Reviews", reviews });
  } catch (e) {
    next(e);
  }
});

router.post("/reviews", formLimiter, async (req, res, next) => {
  try {
    if (!req.user) {
      req.flash("info", "Please log in to write a review.");
      return res.redirect("/login");
    }
    const rating = Math.min(5, Math.max(1, parseInt(req.body.rating, 10) || 5));
    const text = str(req.body.text, 1000);
    if (text.length < 10) {
      req.flash("error", "Please write at least a sentence about your experience.");
      return res.redirect("/reviews");
    }
    await Review.create({ user: req.user._id, name: req.user.name, rating, text });
    req.flash("success", "Thank you! Your review will appear after it is approved.");
    res.redirect("/reviews");
  } catch (e) {
    next(e);
  }
});

module.exports = router;
