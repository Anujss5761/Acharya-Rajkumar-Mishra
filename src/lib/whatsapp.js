// WhatsApp alerts to Acharya ji's own number (new bookings, payments).
//
// Option 1 – CallMeBot (free, personal use):
//   From Acharya ji's WhatsApp, send "I allow callmebot to send me messages" to the CallMeBot number
//   shown on callmebot.com (WhatsApp → Free API); the bot replies with an API key.
//   Set CALLMEBOT_PHONE (e.g. +919044880666) and CALLMEBOT_APIKEY.
// Option 2 – WhatsApp Cloud API (Meta, paid per message, needs an approved template with one {{1}} variable):
//   WA_CLOUD_TOKEN, WA_PHONE_NUMBER_ID, WA_ADMIN_TO (e.g. 919044880666), WA_TEMPLATE (name), WA_TEMPLATE_LANG (default en).
const { money, fmtDate, MODE_LABELS } = require("./helpers");

function provider() {
  if (process.env.CALLMEBOT_PHONE && process.env.CALLMEBOT_APIKEY) return "callmebot";
  if (process.env.WA_CLOUD_TOKEN && process.env.WA_PHONE_NUMBER_ID && process.env.WA_ADMIN_TO && process.env.WA_TEMPLATE) return "cloud";
  return "none";
}

async function withTimeout(promise, ms = 10000) {
  let t;
  const timeout = new Promise((_, rej) => (t = setTimeout(() => rej(new Error("timeout")), ms)));
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(t);
  }
}

/** Sends a WhatsApp text to the admin. Never throws – returns { ok, provider, error? }. */
async function notifyAdmin(text) {
  const kind = provider();
  if (kind === "none") return { ok: false, provider: kind, error: "WhatsApp alerts are not set up" };
  const body = String(text).slice(0, kind === "cloud" ? 1000 : 1500);
  try {
    if (kind === "callmebot") {
      const url = `https://api.callmebot.com/whatsapp.php?phone=${encodeURIComponent(process.env.CALLMEBOT_PHONE)}&text=${encodeURIComponent(body)}&apikey=${encodeURIComponent(process.env.CALLMEBOT_APIKEY)}`;
      const r = await withTimeout(fetch(url));
      const reply = await r.text().catch(() => "");
      if (!r.ok || /error|invalid|not activated/i.test(reply.slice(0, 300))) throw new Error(`CallMeBot ${r.status}: ${reply.replace(/<[^>]+>/g, " ").trim().slice(0, 120)}`);
      return { ok: true, provider: kind };
    }
    // Template variables can't contain new lines or long runs of spaces.
    const param = body.replace(/\s*\n+\s*/g, " · ").replace(/\s{2,}/g, " ");
    const r = await withTimeout(
      fetch(`https://graph.facebook.com/v21.0/${process.env.WA_PHONE_NUMBER_ID}/messages`, {
        method: "POST",
        headers: { Authorization: `Bearer ${process.env.WA_CLOUD_TOKEN}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          to: process.env.WA_ADMIN_TO.replace(/\D/g, ""),
          type: "template",
          template: {
            name: process.env.WA_TEMPLATE,
            language: { code: process.env.WA_TEMPLATE_LANG || "en" },
            components: [{ type: "body", parameters: [{ type: "text", text: param }] }]
          }
        })
      })
    );
    if (!r.ok) throw new Error(`WhatsApp Cloud API ${r.status}: ${(await r.text().catch(() => "")).slice(0, 160)}`);
    return { ok: true, provider: kind };
  } catch (err) {
    console.error("WhatsApp alert failed:", err.message);
    return { ok: false, provider: kind, error: err.message };
  }
}

function bookingText(b, siteUrl) {
  const d = b.details;
  const types = (b.consultItems && b.consultItems.length ? b.consultItems.map((x) => x.name) : b.consultTypes || []).join(", ");
  const fee = b.price > 0 ? `${money(b.price)} (${b.paymentStatus === "paid" ? "paid" : "awaiting payment"})` : "On request";
  return [
    `🔱 New booking #${b._id} – ${b.serviceName}`,
    `👤 ${d.name} · ${d.phone}${d.email ? " · " + d.email : ""}`,
    `🎂 ${fmtDate(d.dob)}${d.tob ? " " + d.tob : ""} · ${d.pob}`,
    d.city ? `📍 Lives in ${d.city}` : null,
    types ? `🧭 ${types}` : null,
    `💰 Fee: ${fee}`,
    `☎️ Prefers: ${MODE_LABELS[b.preferredMode] || b.preferredMode}${b.preferredDate ? " on " + fmtDate(b.preferredDate) : ""}`,
    b.concern ? `📝 ${b.concern.slice(0, 300)}${b.concern.length > 300 ? "…" : ""}` : null,
    siteUrl ? `🔗 ${siteUrl}/admin/bookings/${b._id}` : null
  ].filter(Boolean).join("\n");
}

function paymentText(b, amountRupees, paymentId, siteUrl) {
  return [
    `✅ Payment received – ${money(amountRupees)}`,
    `Booking #${b._id} · ${b.serviceName}`,
    `👤 ${b.details.name} · ${b.details.phone}`,
    paymentId ? `Razorpay ID: ${paymentId}` : null,
    siteUrl ? `🔗 ${siteUrl}/admin/bookings/${b._id}` : null
  ].filter(Boolean).join("\n");
}

module.exports = { notifyAdmin, bookingText, paymentText, provider };
