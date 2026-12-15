const express = require("express");
const mongoose = require("mongoose");
const { Booking, Payment } = require("../models");
const razorpay = require("../lib/razorpay");

const router = express.Router();

router.use((req, res, next) => {
  if (!req.user) return res.status(401).json({ ok: false, error: "Please log in again." });
  next();
});

/** Create a Razorpay order for one of the user's unpaid bookings. Amount comes from the booking, never the browser. */
router.post("/order", async (req, res, next) => {
  try {
    const id = req.body.bookingId;
    if (!mongoose.isValidObjectId(id)) return res.status(400).json({ ok: false, error: "Invalid booking" });
    const booking = await Booking.findOne({ _id: id, user: req.user._id });
    if (!booking) return res.status(404).json({ ok: false, error: "Booking not found" });
    if (booking.paymentStatus === "paid") return res.status(400).json({ ok: false, error: "This booking is already paid." });
    if (booking.status === "cancelled") return res.status(400).json({ ok: false, error: "This booking was cancelled." });
    if (!(booking.price > 0)) return res.status(400).json({ ok: false, error: "No online payment is needed for this booking." });
    if (!razorpay.keys().ready) return res.status(503).json({ ok: false, error: "Online payment is not set up yet. Please contact us on WhatsApp." });

    const amountPaise = Math.round(booking.price * 100);
    const order = await razorpay.createOrder({
      amountPaise,
      receipt: `bk_${booking._id}`.slice(0, 40),
      notes: { bookingId: String(booking._id), service: booking.serviceName, userEmail: req.user.email }
    });
    await Payment.create({ booking: booking._id, user: req.user._id, orderId: order.id, amount: order.amount, currency: order.currency });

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

/** Marks a payment paid after checking Razorpay's signature. Shared with the webhook. */
async function markPaid(orderId, paymentId, signature) {
  const payment = await Payment.findOne({ orderId });
  if (!payment) return null;
  if (payment.status !== "paid") {
    payment.status = "paid";
    payment.paymentId = paymentId;
    if (signature) payment.signature = signature;
    payment.paidAt = new Date();
    await payment.save();
  }
  await Booking.updateOne({ _id: payment.booking }, { $set: { paymentStatus: "paid" } });
  // Move out of "awaiting payment" without overriding a status the admin already set.
  await Booking.updateOne({ _id: payment.booking, status: "awaiting_payment" }, { $set: { status: "pending" } });
  return payment;
}

router.post("/verify", async (req, res, next) => {
  try {
    const { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: signature } = req.body || {};
    const payment = await Payment.findOne({ orderId: String(orderId || ""), user: req.user._id });
    if (!payment) return res.status(404).json({ ok: false, error: "Payment not found" });
    if (!razorpay.verifyCheckoutSignature(String(orderId), String(paymentId || ""), String(signature || ""))) {
      payment.status = "failed";
      await payment.save();
      return res.status(400).json({ ok: false, error: "Payment could not be verified. If money was deducted, contact us with your payment ID." });
    }
    await markPaid(String(orderId), String(paymentId), String(signature));
    req.flash("success", "Payment successful! Acharya ji's team will contact you to confirm your consultation time.");
    res.json({ ok: true, redirect: `/account/bookings/${payment.booking}` });
  } catch (e) {
    next(e);
  }
});

router.post("/failed", async (req, res, next) => {
  try {
    const orderId = String((req.body && req.body.orderId) || "");
    await Payment.updateOne({ orderId, user: req.user._id, status: "created" }, { $set: { status: "failed" } });
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

module.exports = router;
module.exports.markPaid = markPaid;
