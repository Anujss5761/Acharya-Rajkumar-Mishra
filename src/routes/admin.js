const express = require("express");
const { requireAdmin } = require("../middleware/auth");
const { toId, Users, Services, ConsultTypes, Bookings, Files, Payments, Messages, Reviews, BOOKING_STATUSES } = require("../models");
const { str, slugify, fmtDate, siteUrl } = require("../lib/helpers");
const push = require("../lib/push");
const whatsapp = require("../lib/whatsapp");
const turn = require("../lib/turn");

const router = express.Router();
router.use(requireAdmin);

const PAGE = 25;
const page = (req) => Math.max(1, parseInt(req.query.page, 10) || 1);

/* ---------- Dashboard ---------- */
router.get("/", async (req, res, next) => {
  try {
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const sixMonthsAgo = new Date(now.getFullYear(), now.getMonth() - 5, 1);

    const [total, month, status, newMessages, pendingReviews, users, recent, paid] = await Promise.all([
      Payments.totals(),
      Payments.totals(monthStart),
      Bookings.statusCounts(),
      Messages.countNew(),
      Reviews.countPending(),
      Users.countByRole("user"),
      Bookings.recent(8),
      Payments.paidSince(sixMonthsAgo)
    ]);

    // Revenue per month for the last 6 months
    const months = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      months.push({ key: `${d.getFullYear()}-${d.getMonth()}`, label: d.toLocaleString("en-IN", { month: "short" }), sum: 0 });
    }
    for (const p of paid) {
      const d = new Date(p.paidAt);
      const m = months.find((x) => x.key === `${d.getFullYear()}-${d.getMonth()}`);
      if (m) m.sum += p.amount / 100;
    }
    const maxMonth = Math.max(1, ...months.map((m) => m.sum));

    res.render("admin/dashboard", {
      title: "Dashboard",
      stats: {
        revenue: total.sum / 100,
        paidCount: total.n,
        monthRevenue: month.sum / 100,
        pending: status.pending || 0,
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
    const status = BOOKING_STATUSES.includes(req.query.status) ? req.query.status : "";
    const search = str(req.query.q, 60);
    const p = page(req);
    const { bookings, total } = await Bookings.list({ status, search, limit: PAGE, offset: (p - 1) * PAGE });
    res.render("admin/bookings", { title: "Bookings", bookings, total, p, pages: Math.ceil(total / PAGE), status, search, statuses: BOOKING_STATUSES });
  } catch (e) {
    next(e);
  }
});

router.get("/bookings/:id", async (req, res, next) => {
  try {
    const id = toId(req.params.id);
    if (!id) return next();
    const booking = await Bookings.get(id);
    if (!booking) return next();
    const [payments, files] = await Promise.all([Payments.forBooking(id), Files.forBooking(id)]);
    res.render("admin/booking", { title: "Booking", booking, payments, files, statuses: BOOKING_STATUSES });
  } catch (e) {
    next(e);
  }
});

router.get("/bookings/:id/files/:fileId", async (req, res, next) => {
  try {
    const id = toId(req.params.id);
    const fileId = toId(req.params.fileId);
    if (!id || !fileId) return next();
    const file = await Files.get(fileId, id);
    if (!file) return next();
    res.set({
      "Content-Type": file.mime,
      "Content-Length": String(file.data.length),
      "Content-Disposition": `${req.query.download ? "attachment" : "inline"}; filename="${file.filename.replace(/"/g, "")}"`,
      "Cache-Control": "private, max-age=3600"
    });
    res.end(file.data);
  } catch (e) {
    next(e);
  }
});

router.post("/bookings/:id", async (req, res, next) => {
  try {
    const id = toId(req.params.id);
    if (!id) return next();
    const booking = await Bookings.get(id);
    if (!booking) return next();
    const when = str(req.body.scheduledAt, 16);
    const status = BOOKING_STATUSES.includes(req.body.status) ? req.body.status : booking.status;
    // datetime-local is entered in India time
    const scheduledAt = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(when) ? new Date(`${when}:00+05:30`) : null;
    await Bookings.adminUpdate(id, {
      status,
      paymentStatus: ["unpaid", "paid", "not_required", "refunded"].includes(req.body.paymentStatus) ? req.body.paymentStatus : booking.paymentStatus,
      scheduledAt,
      adminNotes: str(req.body.adminNotes, 3000)
    });
    // Let the client know about changes that matter to them
    const timeChanged = scheduledAt && (!booking.scheduledAt || new Date(booking.scheduledAt).getTime() !== scheduledAt.getTime());
    const ownerId = booking.user && booking.user._id;
    if (ownerId && (timeChanged || (status !== booking.status && ["confirmed", "completed", "cancelled"].includes(status)))) {
      const title =
        status === "cancelled" ? "Booking cancelled"
        : status === "completed" ? "🙏 Consultation completed"
        : timeChanged ? "📅 Consultation time fixed"
        : "✅ Booking confirmed";
      const body = status === "cancelled" || status === "completed" ? booking.serviceName : `${booking.serviceName}${scheduledAt ? " · " + fmtDate(scheduledAt, true) : ""}`;
      push.toUser(ownerId, { kind: "update", title, body, url: `/account/bookings/${id}`, tag: `booking-${id}` });
    }
    req.flash("success", "Booking updated.");
    res.redirect(`/admin/bookings/${id}`);
  } catch (e) {
    next(e);
  }
});

/* ---------- Payments ---------- */
router.get("/payments", async (req, res, next) => {
  try {
    const status = ["created", "paid", "failed"].includes(req.query.status) ? req.query.status : "paid";
    const month = /^\d{4}-\d{2}$/.test(req.query.month || "") ? req.query.month : "";
    let from = null;
    let to = null;
    if (month) {
      const [y, m] = month.split("-").map(Number);
      from = new Date(y, m - 1, 1);
      to = new Date(y, m, 1);
    }
    const p = page(req);
    const { payments, total, sum } = await Payments.list({ status, from, to, limit: PAGE, offset: (p - 1) * PAGE });
    res.render("admin/payments", { title: "Payments", payments, total, p, pages: Math.ceil(total / PAGE), status, month, sum: sum / 100 });
  } catch (e) {
    next(e);
  }
});

/* ---------- Services ---------- */
router.get("/services", async (req, res, next) => {
  try {
    res.render("admin/services", { title: "Services & prices", services: await Services.listAll() });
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
    price: Math.max(0, Math.round(parseFloat(body.price) || 0)), // whole rupees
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
    const errors = [];
    if (!data.name || !data.slug) errors.push("Name is required.");
    else if (await Services.slugTaken(data.slug)) errors.push("A service with this web address already exists.");
    if (errors.length) return res.status(400).render("admin/service-form", { title: "New service", service: data, isNew: true, errors });
    await Services.create(data);
    req.flash("success", `Service "${data.name}" added.`);
    res.redirect("/admin/services");
  } catch (e) {
    next(e);
  }
});

router.get("/services/:id", async (req, res, next) => {
  try {
    const id = toId(req.params.id);
    if (!id) return next();
    const service = await Services.byId(id);
    if (!service) return next();
    res.render("admin/service-form", { title: `Edit ${service.name}`, service, isNew: false });
  } catch (e) {
    next(e);
  }
});

router.post("/services/:id", async (req, res, next) => {
  try {
    const id = toId(req.params.id);
    if (!id) return next();
    const service = await Services.byId(id);
    if (!service) return next();
    const data = readService(req.body);
    const errors = [];
    if (!data.name || !data.slug) errors.push("Name is required.");
    else if (await Services.slugTaken(data.slug, id)) errors.push("Another service already uses this web address.");
    if (errors.length) {
      return res.status(400).render("admin/service-form", { title: `Edit ${service.name}`, service: { ...data, _id: id }, isNew: false, errors });
    }
    await Services.update(id, data);
    req.flash("success", "Service saved.");
    res.redirect("/admin/services");
  } catch (e) {
    next(e);
  }
});

router.post("/services/:id/delete", async (req, res, next) => {
  try {
    const id = toId(req.params.id);
    if (!id) return next();
    if (await Services.hasBookings(id)) {
      req.flash("error", "This service has bookings, so it can't be deleted. Untick “Show on website” to hide it instead.");
    } else {
      await Services.remove(id);
      req.flash("success", "Service deleted.");
    }
    res.redirect("/admin/services");
  } catch (e) {
    next(e);
  }
});

/* ---------- Consultation types & prices ---------- */
router.get("/consult-types", async (req, res, next) => {
  try {
    res.render("admin/consult-types", { title: "Consultation types & prices", types: await ConsultTypes.listAll() });
  } catch (e) {
    next(e);
  }
});

const rupees = (v) => Math.max(0, Math.min(1000000, Math.round(parseFloat(v) || 0)));

// Save all prices at once (one form with a row per type)
router.post("/consult-types", async (req, res, next) => {
  try {
    const types = await ConsultTypes.listAll();
    const errors = [];
    const seen = new Set();
    for (const ct of types) {
      const name = str(req.body[`name_${ct._id}`], 60) || ct.name;
      if (seen.has(name.toLowerCase())) errors.push(`"${name}" is listed twice.`);
      seen.add(name.toLowerCase());
    }
    if (errors.length) {
      req.flash("error", errors.join(" "));
      return res.redirect("/admin/consult-types");
    }
    for (const ct of types) {
      await ConsultTypes.update(ct._id, {
        name: str(req.body[`name_${ct._id}`], 60) || ct.name,
        price: rupees(req.body[`price_${ct._id}`]),
        active: req.body[`active_${ct._id}`] === "on",
        sortOrder: parseInt(req.body[`sort_${ct._id}`], 10) || 0
      });
    }
    req.flash("success", "Prices saved. New bookings use these prices straight away.");
    res.redirect("/admin/consult-types");
  } catch (e) {
    next(e);
  }
});

router.post("/consult-types/new", async (req, res, next) => {
  try {
    const name = str(req.body.name, 60);
    if (!name) req.flash("error", "Please enter a name for the new type.");
    else if (await ConsultTypes.nameTaken(name)) req.flash("error", `"${name}" already exists.`);
    else {
      await ConsultTypes.create({ name, price: rupees(req.body.price), active: true, sortOrder: parseInt(req.body.sortOrder, 10) || 100 });
      req.flash("success", `Added "${name}".`);
    }
    res.redirect("/admin/consult-types");
  } catch (e) {
    next(e);
  }
});

router.post("/consult-types/:id/delete", async (req, res, next) => {
  try {
    const id = toId(req.params.id);
    if (!id) return next();
    await ConsultTypes.remove(id); // past bookings keep their own copy of names and prices
    req.flash("success", "Type removed.");
    res.redirect("/admin/consult-types");
  } catch (e) {
    next(e);
  }
});

/* ---------- Notifications & integrations ---------- */
router.get("/settings", async (req, res, next) => {
  try {
    res.render("admin/settings", {
      title: "Notifications & settings",
      waProvider: whatsapp.provider(),
      waTemplate: whatsapp.TEMPLATE_BODY,
      waTemplateName: process.env.WA_TEMPLATE || "website_alert",
      turnProvider: turn.provider(),
      devices: await require("../models").PushSubs.countForUser(req.user._id)
    });
  } catch (e) {
    next(e);
  }
});

router.post("/settings/whatsapp-test", async (req, res, next) => {
  try {
    const r = await whatsapp.notifyAdmin(whatsapp.testAlert(siteUrl(req)));
    req.flash(r.ok ? "success" : "error", r.ok ? "Test message sent – check Acharya ji's WhatsApp." : `WhatsApp test failed: ${r.error}`);
    res.redirect("/admin/settings");
  } catch (e) {
    next(e);
  }
});

/* ---------- Users ---------- */
router.get("/users", async (req, res, next) => {
  try {
    const search = str(req.query.q, 60);
    const p = page(req);
    const { users, total } = await Users.list({ search, limit: PAGE, offset: (p - 1) * PAGE });
    res.render("admin/users", { title: "Users", users, total, p, pages: Math.ceil(total / PAGE), search });
  } catch (e) {
    next(e);
  }
});

router.get("/users/:id", async (req, res, next) => {
  try {
    const id = toId(req.params.id);
    if (!id) return next();
    const u = await Users.byId(id);
    if (!u) return next();
    const [bookings, paid] = await Promise.all([Bookings.forUser(id), Payments.totalPaidByUser(id)]);
    res.render("admin/user", { title: u.name, u, bookings, totalPaid: Number(paid) / 100 });
  } catch (e) {
    next(e);
  }
});

router.post("/users/:id", async (req, res, next) => {
  try {
    const id = toId(req.params.id);
    if (!id) return next();
    const u = await Users.byId(id);
    if (!u) return next();
    if (id === req.user._id) {
      req.flash("error", "You can't change your own access here.");
      return res.redirect(`/admin/users/${id}`);
    }
    await Users.setAccess(id, { role: ["user", "admin"].includes(req.body.role) ? req.body.role : u.role, active: req.body.active === "on" });
    req.flash("success", "User updated.");
    res.redirect(`/admin/users/${id}`);
  } catch (e) {
    next(e);
  }
});

/* ---------- Messages ---------- */
router.get("/messages", async (req, res, next) => {
  try {
    const status = ["new", "read", "replied"].includes(req.query.status) ? req.query.status : "";
    const p = page(req);
    const { messages, total } = await Messages.list({ status, limit: PAGE, offset: (p - 1) * PAGE });
    res.render("admin/messages", { title: "Messages", messages, total, p, pages: Math.ceil(total / PAGE), status });
  } catch (e) {
    next(e);
  }
});

router.post("/messages/:id", async (req, res, next) => {
  try {
    const id = toId(req.params.id);
    if (!id) return next();
    if (req.body.action === "delete") {
      await Messages.remove(id);
      req.flash("success", "Message deleted.");
    } else if (["new", "read", "replied"].includes(req.body.status)) {
      await Messages.setStatus(id, req.body.status);
    }
    const back = ["new", "read", "replied"].includes(req.body.back) ? `?status=${req.body.back}` : "";
    res.redirect("/admin/messages" + back);
  } catch (e) {
    next(e);
  }
});

/* ---------- Reviews ---------- */
router.get("/reviews", async (req, res, next) => {
  try {
    res.render("admin/reviews", { title: "Reviews", reviews: await Reviews.all() });
  } catch (e) {
    next(e);
  }
});

router.post("/reviews/:id", async (req, res, next) => {
  try {
    const id = toId(req.params.id);
    if (!id) return next();
    if (req.body.action === "delete") await Reviews.remove(id);
    else await Reviews.setApproved(id, req.body.action === "approve");
    req.flash("success", "Review updated.");
    res.redirect("/admin/reviews");
  } catch (e) {
    next(e);
  }
});

module.exports = router;
