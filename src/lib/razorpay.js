const crypto = require("crypto");

function keys() {
  const id = process.env.RAZORPAY_KEY_ID;
  const secret = process.env.RAZORPAY_KEY_SECRET;
  return { id, secret, ready: Boolean(id && secret) };
}

/** Create an order on Razorpay. amountPaise must be an integer. */
async function createOrder({ amountPaise, receipt, notes }) {
  const { id, secret, ready } = keys();
  if (!ready) throw new Error("Razorpay keys are not configured");
  const res = await fetch("https://api.razorpay.com/v1/orders", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Basic " + Buffer.from(`${id}:${secret}`).toString("base64")
    },
    body: JSON.stringify({ amount: amountPaise, currency: "INR", receipt, notes })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.id) {
    throw new Error((data.error && data.error.description) || `Razorpay order failed (${res.status})`);
  }
  return data;
}

function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

/** Checkout signature: HMAC_SHA256(order_id + "|" + payment_id, key_secret) */
function verifyCheckoutSignature(orderId, paymentId, signature, secret = keys().secret) {
  if (!orderId || !paymentId || !signature || !secret) return false;
  const expected = crypto.createHmac("sha256", secret).update(`${orderId}|${paymentId}`).digest("hex");
  return safeEqual(expected, signature);
}

/** Webhook signature: HMAC_SHA256(raw body, webhook_secret) */
function verifyWebhookSignature(rawBody, signature, secret = process.env.RAZORPAY_WEBHOOK_SECRET) {
  if (!rawBody || !signature || !secret) return false;
  const expected = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
  return safeEqual(expected, signature);
}

module.exports = { keys, createOrder, verifyCheckoutSignature, verifyWebhookSignature };
