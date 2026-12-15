const express = require("express");
const rateLimit = require("express-rate-limit");
const { Services, ConsultTypes, Reviews, Messages } = require("../models");
const { str, isEmail, isPhone } = require("../lib/helpers");

const router = express.Router();
const formLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false });

router.get("/", async (req, res, next) => {
  try {
    const [services, reviews, fromPrice] = await Promise.all([
      Services.listActive({ featuredFirst: true, limit: 8 }),
      Reviews.approved(6),
      ConsultTypes.minPrice()
    ]);
    res.render("pages/home", { title: "Vedic Astrologer in Kanpur", services, reviews, fromPrice });
  } catch (e) {
    next(e);
  }
});

router.get("/about", (req, res) => res.render("pages/about", { title: "About Acharya ji" }));

router.get("/services", async (req, res, next) => {
  try {
    const [services, types] = await Promise.all([Services.listActive(), ConsultTypes.listActive()]);
    const fromPrice = Math.min(...types.map((x) => x.price).filter((p) => p > 0), Infinity);
    res.render("pages/services", { title: "Services & Fees", services, types, fromPrice: isFinite(fromPrice) ? fromPrice : 0 });
  } catch (e) {
    next(e);
  }
});

router.get("/services/:slug", async (req, res, next) => {
  try {
    const service = await Services.bySlug(req.params.slug);
    if (!service) return next();
    const fromPrice = await ConsultTypes.minPrice();
    res.render("pages/service", { title: service.name, service, fromPrice });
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

    await Messages.create(form);
    req.flash("success", "Thank you! Your message has been sent. We'll get back to you soon.");
    res.redirect("/contact");
  } catch (e) {
    next(e);
  }
});

router.get("/reviews", async (req, res, next) => {
  try {
    const reviews = await Reviews.approved();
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
    await Reviews.create({ user: req.user._id, name: req.user.name, rating, text });
    req.flash("success", "Thank you! Your review will appear after it is approved.");
    res.redirect("/reviews");
  } catch (e) {
    next(e);
  }
});

module.exports = router;
