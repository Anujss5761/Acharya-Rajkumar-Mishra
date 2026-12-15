const express = require("express");
const mongoose = require("mongoose");
const { requireAdmin } = require("../middleware/auth");
const { User, Service, Booking, Payment, Message, Review, BOOKING_STATUSES } = require("../models");
const { str, slugify, escapeRegex } = require("../lib/helpers");

const router = express.Router();
router.use(requireAdmin);

const validId = (id) => mongoose.isValidObjectId(id);
const PAGE = 25;

function page(req) {
  return Math.max(1, parseInt(req.query.page, 10) || 1);
}

/* ---------- Dashboard ---------- */
router.get("/", async (req, res, next) => {
  try {
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const sixMonthsAgo = new Date(now.getFullYear(), now.getMonth() - 5, 1);

    const [totalRev, monthRev, byStatus, newMessages, pendingReviews, users, recent, monthly] = await Promise.all([
      Payment.aggregate([{ $match: { status: "paid" } }, { $group: { _id: null, sum: { $sum: "$amount" }, n: { $sum: 1 } } }]),
      Payment.aggregate([{ $match: { status: "paid", paidAt: { $gte: monthStart } } }, { $group: { _id: null, sum: { $sum: "$amount" }, n: { $sum: 1 } } }]),
      Booking.aggregate([{ $group: { _id: "$status", n: { $sum: 1 } } }]),
      Message.countDocuments({ status: "new" }),
      Review.countDocuments({ approved: false }),
      User.countDocuments({ role: "user" }),
      Booking.find().sort({ createdAt: -1 }).limit(8).lean(),
      Payment.find({ status: "paid", paidAt: { $gte: sixMonthsAgo } }, { amount: 1, paidAt: 1 }).lean()
    ]);

    // Revenue per month for the last 6 months (grouped here so it works on any MongoDB version)
    const months = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      months.push({ key: `${d.getFullYear()}-${d.getMonth()}`, label: d.toLocaleString("en-IN", { month: "short" }), sum: 0 });
    }
    for (const p of monthly) {
      const d = new Date(p.paidAt);
      const m = months.find((x) => x.key === `${d.getFullYear()}-${d.getMonth()}`);
      if (m) m.sum += p.amount / 100;
    }
    const maxMonth = Math.max(1, ...months.map((m) => m.sum));

    const status = Object.fromEntries(byStatus.map((s) => [s._id, s.n]));
    res.render("admin/dashboard", {
      title: "Dashboard",
      stats: {
        revenue: (totalRev[0] ? totalRev[0].sum : 0) / 100,
        paidCount: totalRev[0] ? totalRev[0].n : 0,
        monthRevenue: (monthRev[0] ? monthRev[0].sum : 0) / 100,
        pending: (status.pending || 0),
        confirmed: status.confirmed || 0,
        awaiting: status.awaiting_payment || 0,
        newMessages,
        pendingReviews,
        users
      },
      months,
      maxMonth,
      recent
    });
  } catch (e) {
    next(e);
  }
});

/* ---------- Bookings ---------- */
router.get("/bookings", async (req, res, next) => {
  try {
    const q = {};
    const status = BOOKING_STATUSES.includes(req.query.status) ? req.query.status : "";
    if (status) q.status = status;
    const search = str(req.query.q, 60);
    if (search) {
      const rx = new RegExp(escapeRegex(search), "i");
      q.$or = [{ "details.name": rx }, { "details.phone": rx }, { "details.email": rx }, { serviceName: rx }];
    }
    const p = page(req);
    const [bookings, total] = await Promise.all([
      Booking.find(q).sort({ createdAt: -1 }).skip((p - 1) * PAGE).limit(PAGE).lean(),
      Booking.countDocuments(q)
    ]);
    res.render("admin/bookings", { title: "Bookings", bookings, total, p, pages: Math.ceil(total / PAGE), status, search, statuses: BOOKING_STATUSES });
  } catch (e) {
    next(e);
  }
});

router.get("/bookings/:id", async (req, res, next) => {
  try {
    if (!validId(req.params.id)) return next();
    const booking = await Booking.findById(req.params.id).populate("user", "name email phone").lean();
    if (!booking) return next();
    const payments = await Payment.find({ booking: booking._id }).sort({ createdAt: -1 }).lean();
    res.render("admin/booking", { title: "Booking", booking, payments, statuses: BOOKING_STATUSES });
  } catch (e) {
    next(e);
  }
});

router.post("/bookings/:id", async (req, res, next) => {
  try {
    if (!validId(req.params.id)) return next();
    const booking = await Booking.findById(req.params.id);
    if (!booking) return next();
    if (BOOKING_STATUSES.includes(req.body.status)) booking.status = req.body.status;
    if (["unpaid", "paid", "not_required", "refunded"].includes(req.body.paymentStatus)) booking.paymentStatus = req.body.paymentStatus;
    const when = str(req.body.scheduledAt, 16);
    // datetime-local is entered in India time
    booking.scheduledAt = when ? new Date(`${when}:00+05:30`) : undefined;
    booking.adminNotes = str(req.body.adminNotes, 3000);
    await booking.save();
    req.flash("success", "Booking updated.");
    res.redirect(`/admin/bookings/${booking._id}`);
  } catch (e) {
    next(e);
  }
});

/* ---------- Payments ---------- */
router.get("/payments", async (req, res, next) => {
  try {
    const q = {};
    const status = ["created", "paid", "failed"].includes(req.query.status) ? req.query.status : "paid";
    q.status = status;
    const month = /^\d{4}-\d{2}$/.test(req.query.month || "") ? req.query.month : "";
    if (month) {
      const [y, m] = month.split("-").map(Number);
      q.createdAt = { $gte: new Date(y, m - 1, 1), $lt: new Date(y, m, 1) };
    }
    const p = page(req);
    const [payments, total, sum] = await Promise.all([
      Payment.find(q).sort({ createdAt: -1 }).skip((p - 1) * PAGE).limit(PAGE).populate("user", "name email").populate("booking", "serviceName").lean(),
      Payment.countDocuments(q),
      Payment.aggregate([{ $match: q }, { $group: { _id: null, s: { $sum: "$amount" } } }])
    ]);
    res.render("admin/payments", { title: "Payments", payments, total, p, pages: Math.ceil(total / PAGE), status, month, sum: (sum[0] ? sum[0].s : 0) / 100 });
  } catch (e) {
    next(e);
  }
});

/* ---------- Services ---------- */
router.get("/services", async (req, res, next) => {
  try {
    const services = await Service.find().sort({ sortOrder: 1, name: 1 }).lean();
    res.render("admin/services", { title: "Services & prices", services });
  } catch (e) {
    next(e);
  }
});

function readService(body) {
  return {
    name: str(body.name, 80),
    slug: slugify(body.slug || body.name),
    icon: str(body.icon, 4) || "✦",
    summary: str(body.summary, 200),
    description: str(body.description, 3000),
    price: Math.max(0, Math.round((parseFloat(body.price) || 0) * 100) / 100),
    durationMins: Math.max(0, parseInt(body.durationMins, 10) || 0),
    sortOrder: parseInt(body.sortOrder, 10) || 0,
    active: body.active === "on",
    featured: body.featured === "on"
  };
}

router.get("/services/new", (req, res) => {
  res.render("admin/service-form", { title: "New service", service: { active: true, icon: "✦", durationMins: 45 }, isNew: true });
});

router.post("/services/new", async (req, res, next) => {
  try {
    const data = readService(req.body);
    if (!data.name || !data.slug) {
      return res.status(400).render("admin/service-form", { title: "New service", service: data, isNew: true, errors: ["Name is required."] });
    }
    if (await Service.exists({ slug: data.slug })) {
      return res.status(400).render("admin/service-form", { title: "New service", service: data, isNew: true, errors: ["A service with this web address already exists."] });
    }
    await Service.create(data);
    req.flash("success", `Service "${data.name}" added.`);
    res.redirect("/admin/services");
  } catch (e) {
    next(e);
  }
});

router.get("/services/:id", async (req, res, next) => {
  try {
    if (!validId(req.params.id)) return next();
    const service = await Service.findById(req.params.id).lean();
    if (!service) return next();
    res.render("admin/service-form", { title: `Edit ${service.name}`, service, isNew: false });
  } catch (e) {
    next(e);
  }
});

router.post("/services/:id", async (req, res, next) => {
  try {
    if (!validId(req.params.id)) return next();
    const service = await Service.findById(req.params.id);
    if (!service) return next();
    const data = readService(req.body);
    const errors = [];
    if (!data.name || !data.slug) errors.push("Name is required.");
    if (data.slug && (await Service.exists({ slug: data.slug, _id: { $ne: service._id } }))) errors.push("Another service already uses this web address.");
    if (errors.length) {
      return res.status(400).render("admin/service-form", { title: `Edit ${service.name}`, service: { ...data, _id: service._id }, isNew: false, errors });
    }
    Object.assign(service, data);
    await service.save();
    req.flash("success", "Service saved.");
    res.redirect("/admin/services");
  } catch (e) {
    next(e);
  }
});

router.post("/services/:id/delete", async (req, res, next) => {
  try {
    if (!validId(req.params.id)) return next();
    if (await Booking.exists({ service: req.params.id })) {
      req.flash("error", "This service has bookings, so it can't be deleted. Untick “Show on website” to hide it instead.");
    } else {
      await Service.deleteOne({ _id: req.params.id });
      req.flash("success", "Service deleted.");
    }
    res.redirect("/admin/services");
  } catch (e) {
    next(e);
  }
});

/* ---------- Users ---------- */
router.get("/users", async (req, res, next) => {
  try {
    const q = {};
    const search = str(req.query.q, 60);
    if (search) {
      const rx = new RegExp(escapeRegex(search), "i");
      q.$or = [{ name: rx }, { email: rx }, { phone: rx }];
    }
    const p = page(req);
    const [users, total] = await Promise.all([
      User.find(q, { passwordHash: 0 }).sort({ createdAt: -1 }).skip((p - 1) * PAGE).limit(PAGE).lean(),
      User.countDocuments(q)
    ]);
    res.render("admin/users", { title: "Users", users, total, p, pages: Math.ceil(total / PAGE), search });
  } catch (e) {
    next(e);
  }
});

router.get("/users/:id", async (req, res, next) => {
  try {
    if (!validId(req.params.id)) return next();
    const u = await User.findById(req.params.id, { passwordHash: 0 }).lean();
    if (!u) return next();
    const [bookings, paid] = await Promise.all([
      Booking.find({ user: u._id }).sort({ createdAt: -1 }).lean(),
      Payment.aggregate([{ $match: { user: u._id, status: "paid" } }, { $group: { _id: null, s: { $sum: "$amount" } } }])
    ]);
    res.render("admin/user", { title: u.name, u, bookings, totalPaid: (paid[0] ? paid[0].s : 0) / 100 });
  } catch (e) {
    next(e);
  }
});

router.post("/users/:id", async (req, res, next) => {
  try {
    if (!validId(req.params.id)) return next();
    const u = await User.findById(req.params.id);
    if (!u) return next();
    if (String(u._id) === String(req.user._id)) {
      req.flash("error", "You can't change your own access here.");
      return res.redirect(`/admin/users/${u._id}`);
    }
    if (["user", "admin"].includes(req.body.role)) u.role = req.body.role;
    u.active = req.body.active === "on";
    await u.save();
    req.flash("success", "User updated.");
    res.redirect(`/admin/users/${u._id}`);
  } catch (e) {
    next(e);
  }
});

/* ---------- Messages ---------- */
router.get("/messages", async (req, res, next) => {
  try {
    const status = ["new", "read", "replied"].includes(req.query.status) ? req.query.status : "";
    const q = status ? { status } : {};
    const p = page(req);
    const [messages, total] = await Promise.all([
      Message.find(q).sort({ createdAt: -1 }).skip((p - 1) * PAGE).limit(PAGE).lean(),
      Message.countDocuments(q)
    ]);
    res.render("admin/messages", { title: "Messages", messages, total, p, pages: Math.ceil(total / PAGE), status });
  } catch (e) {
    next(e);
  }
});

router.post("/messages/:id", async (req, res, next) => {
  try {
    if (!validId(req.params.id)) return next();
    if (req.body.action === "delete") {
      await Message.deleteOne({ _id: req.params.id });
      req.flash("success", "Message deleted.");
    } else if (["new", "read", "replied"].includes(req.body.status)) {
      await Message.updateOne({ _id: req.params.id }, { $set: { status: req.body.status } });
    }
    res.redirect("/admin/messages" + (req.body.back ? `?status=${encodeURIComponent(req.body.back)}` : ""));
  } catch (e) {
    next(e);
  }
});

/* ---------- Reviews ---------- */
router.get("/reviews", async (req, res, next) => {
  try {
    const reviews = await Review.find().sort({ approved: 1, createdAt: -1 }).lean();
    res.render("admin/reviews", { title: "Reviews", reviews });
  } catch (e) {
    next(e);
  }
});

router.post("/reviews/:id", async (req, res, next) => {
  try {
    if (!validId(req.params.id)) return next();
    if (req.body.action === "delete") await Review.deleteOne({ _id: req.params.id });
    else await Review.updateOne({ _id: req.params.id }, { $set: { approved: req.body.action === "approve" } });
    req.flash("success", "Review updated.");
    res.redirect("/admin/reviews");
  } catch (e) {
    next(e);
  }
});

module.exports = router;
