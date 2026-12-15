const express = require("express");
const razorpay = require("../lib/razorpay");

const router = express.Router();

/**
 * Razorpay webhook (optional but recommended): marks bookings paid even if the
 * customer closes the browser before the site hears back.
 * Dashboard → Webhooks → URL https://YOUR-DOMAIN/api/payments/webhook, events: payment.captured, order.paid
 */
router.post("/", async (req, res) => {
  const signature = req.get("x-razorpay-signature");
  if (!razorpay.verifyWebhookSignature(req.body, signature)) return res.status(400).send("bad signature");
  try {
    const event = JSON.parse(req.body.toString("utf8"));
    const entity = event.payload && event.payload.payment && event.payload.payment.entity;
    if (entity && entity.order_id && ["payment.captured", "order.paid"].includes(event.event)) {
      // Required lazily to avoid a circular import at startup.
      const { markPaid } = require("./payments");
      await markPaid(entity.order_id, entity.id, "");
    }
    res.json({ ok: true });
  } catch (err) {
    console.error("Webhook error", err);
    res.status(500).send("error");
  }
});

module.exports = router;
