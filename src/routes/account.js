const express = require("express");
const bcrypt = require("bcryptjs");
const { requireUser } = require("../middleware/auth");
const { toId, Users, Services, ConsultTypes, Bookings, Files, Payments } = require("../models");
const { str, isPhone, isEmail, FORM_MODES } = require("../lib/helpers");
const uploads = require("../lib/uploads");
const whatsapp = require("../lib/whatsapp");
const push = require("../lib/push");
const { siteUrl, money } = require("../lib/helpers");

const router = express.Router();
router.use(requireUser);

const GENDERS = ["", "Male", "Female", "Other"];

function sendFile(res, file) {
  res.set({
    "Content-Type": file.mime,
    "Content-Length": String(file.data.length),
    "Content-Disposition": `inline; filename="${file.filename.replace(/"/g, "")}"`,
    "Cache-Control": "private, max-age=3600"
  });
  res.end(file.data);
}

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
    const [payments, files] = await Promise.all([Payments.forBooking(booking._id), Files.forBooking(booking._id)]);
    res.render("account/booking", { title: booking.serviceName, booking, payments, files });
  } catch (e) {
    next(e);
  }
});

router.get("/bookings/:id/files/:fileId", async (req, res, next) => {
  try {
    const id = toId(req.params.id);
    const fileId = toId(req.params.fileId);
    if (!id || !fileId) return next();
    const file = await Files.get(fileId, id, req.user._id);
    if (!file) return next();
    sendFile(res, file);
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
      city: b.city,
      consultTypes: [],
      preferredMode: "",
      saveBirth: true
    };
    const types = await ConsultTypes.listActive();
    res.render("account/book", { title: `Book: ${service.name}`, service, form, types });
  } catch (e) {
    next(e);
  }
});

router.post("/book/:slug", uploads.receive, async (req, res, next) => {
  try {
    if (!req.checkCsrf || !req.checkCsrf()) {
      return res.status(403).render("pages/error", { title: "Session expired", message: "Please go back, refresh the page and try again." });
    }
    const service = await Services.bySlug(req.params.slug);
    if (!service) return next();

    const body = req.body || {};
    // Prices come only from the database – whatever the browser sends is ignored.
    const types = await ConsultTypes.listActive();
    const byName = new Map(types.map((ct) => [ct.name, ct]));
    const picked = [].concat(body.consultTypes || []).map(String).filter((v) => byName.has(v));
    const form = {
      name: str(body.name, 80),
      phone: str(body.phone, 20),
      email: str(body.email, 120).toLowerCase(),
      gender: GENDERS.includes(body.gender) ? body.gender : "",
      dob: str(body.dob, 10),
      tob: str(body.tob, 5),
      pob: str(body.pob, 120),
      city: str(body.city, 120),
      consultTypes: [...new Set(picked)],
      concern: str(body.concern, 3000),
      consultedBefore: ["Yes", "No"].includes(body.consultedBefore) ? body.consultedBefore : "",
      preferredMode: FORM_MODES.includes(body.preferredMode) ? body.preferredMode : "",
      preferredDate: /^\d{4}-\d{2}-\d{2}$/.test(body.preferredDate || "") ? body.preferredDate : "",
      declaration: body.declaration === "on",
      saveBirth: body.saveBirth === "on"
    };

    const errors = [...req.uploadErrors];
    if (!form.name) errors.push("Please enter your full name.");
    if (!isPhone(form.phone)) errors.push("Please enter a valid mobile number.");
    if (!isEmail(form.email)) errors.push("Please enter a valid email address.");
    if (!form.gender) errors.push("Please select your gender.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(form.dob)) errors.push("Please enter your date of birth.");
    if (!/^\d{2}:\d{2}$/.test(form.tob)) errors.push("Please enter your time of birth.");
    if (!form.pob) errors.push("Please enter your place of birth (city, state, country).");
    if (!form.city) errors.push("Please enter your current city.");
    if (!form.consultTypes.length) errors.push("Please select at least one consultation type.");
    if (form.concern.length < 10) errors.push("Please describe your problem or question in a few sentences.");
    if (!form.consultedBefore) errors.push("Please tell us if you have consulted an astrologer before.");
    if (!form.preferredMode) errors.push("Please choose how you'd like the consultation.");
    if (!form.declaration) errors.push("Please tick the declaration to confirm your details are correct.");

    // Only process files once the rest of the form is valid enough to keep them.
    let files = [];
    if (!req.uploadErrors.length) {
      const prepared = await uploads.prepare(req.files);
      files = prepared.files;
      errors.push(...prepared.errors);
    }
    if (errors.length) {
      return res.status(400).render("account/book", { title: `Book: ${service.name}`, service, form, types, errors, filesLost: true });
    }

    // Fee = sum of the chosen consultation types' prices (₹0 = fee on request, no online payment)
    const consultItems = form.consultTypes.map((name) => ({ name, price: byName.get(name).price }));
    const total = consultItems.reduce((s, x) => s + x.price, 0);
    const needsPayment = total > 0;
    const booking = await Bookings.create({
      user: req.user._id,
      service: service._id,
      serviceName: service.name,
      price: total,
      status: needsPayment ? "awaiting_payment" : "pending",
      paymentStatus: needsPayment ? "unpaid" : "not_required",
      details: { name: form.name, email: form.email, phone: form.phone, dob: form.dob, tob: form.tob, pob: form.pob, gender: form.gender, city: form.city },
      consultTypes: form.consultTypes,
      consultItems,
      consultedBefore: form.consultedBefore,
      declaration: true,
      concern: form.concern,
      preferredDate: form.preferredDate,
      preferredMode: form.preferredMode
    });
    for (const f of files) await Files.add(booking._id, f);

    // Tell Acharya ji straight away (doesn't delay the client)
    whatsapp.notifyAdmin(whatsapp.bookingText(booking, siteUrl(req))).catch(() => {});
    push.toAdmins({
      kind: "booking",
      title: `🔱 New booking – ${booking.details.name}`,
      body: `${booking.serviceName} · ${booking.price > 0 ? money(booking.price) + (needsPayment ? " · awaiting payment" : "") : "fee on request"}`,
      url: `/admin/bookings/${booking._id}`,
      tag: `booking-${booking._id}`
    });

    if (form.saveBirth) await Users.saveBirth(req.user._id, form);
    if (form.phone) await Users.setPhoneIfEmpty(req.user._id, form.phone);

    if (needsPayment) return res.redirect(`/account/bookings/${booking._id}?pay=1`);
    req.flash("success", "Your consultation form has been received. Acharya ji's team will contact you to confirm the time and fee.");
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
      city: str(req.body.city, 120),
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
