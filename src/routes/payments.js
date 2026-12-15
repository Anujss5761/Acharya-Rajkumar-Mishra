const express = require("express");
const { toId, Bookings, Payments } = require("../models");
const razorpay = require("../lib/razorpay");
const whatsapp = require("../lib/whatsapp");
const push = require("../lib/push");
const { money, siteUrl } = require("../lib/helpers");

const router = express.Router();

router.use((req, res, next) => {
  if (!req.user) return res.status(401).json({ ok: false, error: "Please log in again." });
  next();
});

/** Create a Razorpay order for one of the user's unpaid bookings. Amount comes from the booking, never the browser. */
router.post("/order", async (req, res, next) => {
  try {
    const id = toId(req.body.bookingId);
    if (!id) return res.status(400).json({ ok: false, error: "Invalid booking" });
    const booking = await Bookings.get(id, req.user._id);
    if (!booking) return res.status(404).json({ ok: false, error: "Booking not found" });
    if (booking.paymentStatus === "paid") return res.status(400).json({ ok: false, error: "This booking is already paid." });
    if (booking.status === "cancelled") return res.status(400).json({ ok: false, error: "This booking was cancelled." });
    if (!(booking.price > 0)) return res.status(400).json({ ok: false, error: "No online payment is needed for this booking." });
    if (!razorpay.keys().ready) return res.status(503).json({ ok: false, error: "Online payment is not set up yet. Please contact us on WhatsApp." });

    const order = await razorpay.createOrder({
      amountPaise: Math.round(booking.price * 100),
      receipt: `bk_${booking._id}_${Date.now()}`.slice(0, 40),
      notes: { bookingId: String(booking._id), service: booking.serviceName, userEmail: req.user.email }
    });
    await Payments.create({ booking: booking._id, user: req.user._id, orderId: order.id, amount: order.amount, currency: order.currency });

    res.json({
      ok: true,
      key: razorpay.keys().id,
      orderId: order.id,
      amount: order.amount,
      currency: order.currency,
      description: booking.serviceName,
      prefill: { name: booking.details.name || req.user.name, email: booking.details.email || req.user.email, contact: booking.details.phone || req.user.phone || "" }
    });
  } catch (e) {
    next(e);
  }
});

/** Marks a payment paid after Razorpay's signature was checked. Shared with the webhook. */
async function markPaid(orderId, paymentId, signature, url = "") {
  const payment = await Payments.byOrder(orderId);
  if (!payment) return null;
  const changed = await Payments.markPaid(orderId, paymentId, signature);
  await Bookings.markPaid(payment.booking);
  if (changed) {
    const booking = await Bookings.get(payment.booking);
    if (booking) {
      whatsapp.notifyAdmin(whatsapp.paymentText(booking, payment.amount / 100, paymentId, url || siteUrl())).catch(() => {});
      push.toAdmins({ kind: "payment", title: `✅ Payment received – ${money(payment.amount / 100)}`, body: `${booking.details.name} · ${booking.serviceName}`, url: `/admin/bookings/${booking._id}`, tag: `paid-${booking._id}` });
    }
  }
  return payment;
}

router.post("/verify", async (req, res, next) => {
  try {
    const body = req.body || {};
    const orderId = String(body.razorpay_order_id || "");
    const paymentId = String(body.razorpay_payment_id || "");
    const signature = String(body.razorpay_signature || "");
    const payment = await Payments.byOrder(orderId, req.user._id);
    if (!payment) return res.status(404).json({ ok: false, error: "Payment not found" });
    if (!razorpay.verifyCheckoutSignature(orderId, paymentId, signature)) {
      await Payments.markFailed(orderId, req.user._id);
      return res.status(400).json({ ok: false, error: "Payment could not be verified. If money was deducted, contact us with your payment ID." });
    }
    await markPaid(orderId, paymentId, signature, siteUrl(req));
    req.flash("success", "Payment successful! Acharya ji's team will contact you to confirm your consultation time.");
    res.json({ ok: true, redirect: `/account/bookings/${payment.booking}` });
  } catch (e) {
    next(e);
  }
});

router.post("/failed", async (req, res, next) => {
  try {
    await Payments.markFailed(String((req.body && req.body.orderId) || ""), req.user._id);
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

module.exports = router;
module.exports.markPaid = markPaid;
