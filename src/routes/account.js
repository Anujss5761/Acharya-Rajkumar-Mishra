const express = require("express");
const bcrypt = require("bcryptjs");
const { requireUser } = require("../middleware/auth");
const { toId, Users, Services, Bookings, Payments } = require("../models");
const { str, isPhone, isEmail } = require("../lib/helpers");

const router = express.Router();
router.use(requireUser);

const MODES = ["phone", "whatsapp", "video", "in_person"];
const GENDERS = ["", "Male", "Female", "Other"];

router.get("/", async (req, res, next) => {
  try {
    const [bookings, payments] = await Promise.all([
      Bookings.forUser(req.user._id, 5),
      Payments.forUser(req.user._id, { paidOnly: true, limit: 5 })
    ]);
    const birthDone = Boolean(req.user.birth && req.user.birth.dob && req.user.birth.pob);
    res.render("account/dashboard", { title: "My account", bookings, payments, birthDone });
  } catch (e) {
    next(e);
  }
});

router.get("/bookings", async (req, res, next) => {
  try {
    const [bookings, payments] = await Promise.all([Bookings.forUser(req.user._id), Payments.forUser(req.user._id)]);
    res.render("account/bookings", { title: "My bookings", bookings, payments });
  } catch (e) {
    next(e);
  }
});

router.get("/bookings/:id", async (req, res, next) => {
  try {
    const id = toId(req.params.id);
    if (!id) return next();
    const booking = await Bookings.get(id, req.user._id);
    if (!booking) return next();
    const payments = await Payments.forBooking(booking._id);
    res.render("account/booking", { title: booking.serviceName, booking, payments });
  } catch (e) {
    next(e);
  }
});

router.post("/bookings/:id/cancel", async (req, res, next) => {
  try {
    const id = toId(req.params.id);
    if (!id) return next();
    const booking = await Bookings.get(id, req.user._id);
    if (!booking) return next();
    // Users can only cancel unpaid bookings; paid ones go through Acharya ji's team.
    if (booking.paymentStatus === "paid" || ["completed", "cancelled"].includes(booking.status)) {
      req.flash("error", "This booking can't be cancelled online. Please contact us on WhatsApp.");
    } else {
      await Bookings.setStatus(booking._id, "cancelled");
      req.flash("success", "Booking cancelled.");
    }
    res.redirect(`/account/bookings/${booking._id}`);
  } catch (e) {
    next(e);
  }
});

/* ---------- New booking ---------- */
router.get("/book/:slug", async (req, res, next) => {
  try {
    const service = await Services.bySlug(req.params.slug);
    if (!service) return next();
    const b = req.user.birth || {};
    const form = {
      name: req.user.name,
      email: req.user.email,
      phone: req.user.phone,
      dob: b.dob,
      tob: b.tob,
      pob: b.pob,
      gender: b.gender,
      preferredMode: "phone",
      saveBirth: true
    };
    res.render("account/book", { title: `Book: ${service.name}`, service, form });
  } catch (e) {
    next(e);
  }
});

router.post("/book/:slug", async (req, res, next) => {
  try {
    const service = await Services.bySlug(req.params.slug);
    if (!service) return next();

    const form = {
      name: str(req.body.name, 80),
      email: str(req.body.email, 120).toLowerCase(),
      phone: str(req.body.phone, 20),
      dob: str(req.body.dob, 10),
      tob: str(req.body.tob, 5),
      pob: str(req.body.pob, 120),
      gender: GENDERS.includes(req.body.gender) ? req.body.gender : "",
      concern: str(req.body.concern, 1500),
      preferredDate: str(req.body.preferredDate, 10),
      preferredMode: MODES.includes(req.body.preferredMode) ? req.body.preferredMode : "phone",
      saveBirth: req.body.saveBirth === "on"
    };
    const errors = [];
    if (!form.name) errors.push("Please enter the name for the consultation.");
    if (!isPhone(form.phone)) errors.push("Please enter a valid phone / WhatsApp number.");
    if (form.email && !isEmail(form.email)) errors.push("Please enter a valid email.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(form.dob)) errors.push("Please enter the date of birth.");
    if (form.tob && !/^\d{2}:\d{2}$/.test(form.tob)) errors.push("Please enter a valid time of birth.");
    if (!form.pob) errors.push("Please enter the place of birth.");
    if (form.preferredDate && !/^\d{4}-\d{2}-\d{2}$/.test(form.preferredDate)) form.preferredDate = "";
    if (errors.length) return res.status(400).render("account/book", { title: `Book: ${service.name}`, service, form, errors });

    const needsPayment = service.price > 0;
    const booking = await Bookings.create({
      user: req.user._id,
      service: service._id,
      serviceName: service.name,
      price: service.price,
      status: needsPayment ? "awaiting_payment" : "pending",
      paymentStatus: needsPayment ? "unpaid" : "not_required",
      details: { name: form.name, email: form.email, phone: form.phone, dob: form.dob, tob: form.tob, pob: form.pob, gender: form.gender },
      concern: form.concern,
      preferredDate: form.preferredDate,
      preferredMode: form.preferredMode
    });

    if (form.saveBirth) await Users.saveBirth(req.user._id, form);
    if (form.phone) await Users.setPhoneIfEmpty(req.user._id, form.phone);

    if (needsPayment) return res.redirect(`/account/bookings/${booking._id}?pay=1`);
    req.flash("success", "Your booking request has been received. Acharya ji's team will contact you to confirm the time and fee.");
    res.redirect(`/account/bookings/${booking._id}`);
  } catch (e) {
    next(e);
  }
});

/* ---------- Profile ---------- */
router.get("/profile", (req, res) => {
  res.render("account/profile", { title: "My profile", form: { ...req.user, ...(req.user.birth || {}) } });
});

router.post("/profile", async (req, res, next) => {
  try {
    const form = {
      name: str(req.body.name, 80),
      phone: str(req.body.phone, 20),
      dob: str(req.body.dob, 10),
      tob: str(req.body.tob, 5),
      pob: str(req.body.pob, 120),
      gender: GENDERS.includes(req.body.gender) ? req.body.gender : ""
    };
    const errors = [];
    if (!form.name) errors.push("Please enter your name.");
    if (form.phone && !isPhone(form.phone)) errors.push("Please enter a valid phone number.");
    if (form.dob && !/^\d{4}-\d{2}-\d{2}$/.test(form.dob)) errors.push("Please enter a valid date of birth.");
    if (form.tob && !/^\d{2}:\d{2}$/.test(form.tob)) errors.push("Please enter a valid time of birth.");
    if (errors.length) {
      return res.status(400).render("account/profile", { title: "My profile", form: { ...form, email: req.user.email }, errors });
    }
    await Users.updateProfile(req.user._id, form);
    req.flash("success", "Profile saved.");
    res.redirect("/account/profile");
  } catch (e) {
    next(e);
  }
});

router.post("/password", async (req, res, next) => {
  try {
    const current = String(req.body.current || "");
    const next1 = String(req.body.password || "");
    if (!(await bcrypt.compare(current, req.user.passwordHash))) {
      req.flash("error", "Your current password is incorrect.");
    } else if (next1.length < 8) {
      req.flash("error", "New password must be at least 8 characters.");
    } else {
      await Users.setPassword(req.user._id, await bcrypt.hash(next1, 12));
      req.flash("success", "Password changed.");
    }
    res.redirect("/account/profile");
  } catch (e) {
    next(e);
  }
});

module.exports = router;
