// WhatsApp alerts to Acharya ji's own number (new bookings, payments).
//
// Option 1 – CallMeBot (free, personal use):
//   From Acharya ji's WhatsApp, send "I allow callmebot to send me messages" to the CallMeBot number
//   shown on callmebot.com (WhatsApp → Free API); the bot replies with an API key.
//   Set CALLMEBOT_PHONE (e.g. +919044880666) and CALLMEBOT_APIKEY.
// Option 2 – WhatsApp Cloud API (Meta). The free test number can message up to 5 verified numbers.
//   WA_CLOUD_TOKEN (permanent system-user token), WA_PHONE_NUMBER_ID, WA_ADMIN_TO (e.g. 919044880666),
//   optional WA_TEMPLATE (default website_alert) and WA_TEMPLATE_LANG (default en).
const { money, fmtDate, MODE_LABELS } = require("./helpers");

// The one Cloud API template to create in WhatsApp Manager (category Utility, language English):
//   name: website_alert
//   body: New update from your website: {{1}}. Details: {{2}}. Open: {{3}} – Acharya Rajkumar Mishra website
const TEMPLATE_BODY = "New update from your website: {{1}}. Details: {{2}}. Open: {{3}} – Acharya Rajkumar Mishra website";

function provider() {
  if (process.env.CALLMEBOT_PHONE && process.env.CALLMEBOT_APIKEY) return "callmebot";
  if (process.env.WA_CLOUD_TOKEN && process.env.WA_PHONE_NUMBER_ID && process.env.WA_ADMIN_TO) return "cloud";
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

// Template values may not contain new lines, tabs or long runs of spaces; keep them short and emoji-free.
function param(s, max) {
  const clean = String(s || "-")
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
  return (clean.length > max ? clean.slice(0, max - 1) + "…" : clean) || "-";
}

/**
 * Sends an alert to Acharya ji's WhatsApp. Never throws – returns { ok, provider, error? }.
 * alert = { text (full message, CallMeBot), summary, details, link (Cloud API template values) }
 */
async function notifyAdmin(alert) {
  const a = typeof alert === "string" ? { text: alert, summary: alert, details: "-", link: "-" } : alert;
  const kind = provider();
  if (kind === "none") return { ok: false, provider: kind, error: "WhatsApp alerts are not set up" };
  try {
    if (kind === "callmebot") {
      const url = `https://api.callmebot.com/whatsapp.php?phone=${encodeURIComponent(process.env.CALLMEBOT_PHONE)}&text=${encodeURIComponent(String(a.text).slice(0, 1500))}&apikey=${encodeURIComponent(process.env.CALLMEBOT_APIKEY)}`;
      const r = await withTimeout(fetch(url));
      const reply = await r.text().catch(() => "");
      if (!r.ok || /error|invalid|not activated/i.test(reply.slice(0, 300))) throw new Error(`CallMeBot ${r.status}: ${reply.replace(/<[^>]+>/g, " ").trim().slice(0, 120)}`);
      return { ok: true, provider: kind };
    }
    const r = await withTimeout(
      fetch(`https://graph.facebook.com/v23.0/${process.env.WA_PHONE_NUMBER_ID}/messages`, {
        method: "POST",
        headers: { Authorization: `Bearer ${process.env.WA_CLOUD_TOKEN}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          to: process.env.WA_ADMIN_TO.replace(/\D/g, ""),
          type: "template",
          template: {
            name: process.env.WA_TEMPLATE || "website_alert",
            language: { code: process.env.WA_TEMPLATE_LANG || "en" },
            components: [
              {
                type: "body",
                parameters: [
                  { type: "text", text: param(a.summary, 120) },
                  { type: "text", text: param(a.details, 380) },
                  { type: "text", text: param(a.link, 200) }
                ]
              }
            ]
          }
        })
      })
    );
    if (!r.ok) {
      const j = await r.json().catch(() => ({}));
      const e = j.error || {};
      throw new Error(`WhatsApp Cloud API ${r.status}: ${e.error_user_msg || e.message || "error"}${e.code ? ` (code ${e.code})` : ""}`);
    }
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
  const mode = `${MODE_LABELS[b.preferredMode] || b.preferredMode}${b.preferredDate ? " on " + fmtDate(b.preferredDate) : ""}`;
  const link = siteUrl ? `${siteUrl}/admin/bookings/${b._id}` : `booking #${b._id}`;
  const text = [
    `🔱 New booking #${b._id} – ${b.serviceName}`,
    `👤 ${d.name} · ${d.phone}${d.email ? " · " + d.email : ""}`,
    `🎂 ${fmtDate(d.dob)}${d.tob ? " " + d.tob : ""} · ${d.pob}`,
    d.city ? `📍 Lives in ${d.city}` : null,
    types ? `🧭 ${types}` : null,
    `💰 Fee: ${fee}`,
    `☎️ Prefers: ${mode}`,
    b.concern ? `📝 ${b.concern.slice(0, 300)}${b.concern.length > 300 ? "…" : ""}` : null,
    siteUrl ? `🔗 ${link}` : null
  ].filter(Boolean).join("\n");
  return {
    text,
    summary: `new booking #${b._id} from ${d.name} (${d.phone}) for ${b.serviceName}`,
    details: [
      `Fee ${fee}`,
      types && `Types: ${types}`,
      `Born ${fmtDate(d.dob)}${d.tob ? " " + d.tob : ""}, ${d.pob}`,
      d.city && `Lives in ${d.city}`,
      `Prefers ${mode}`,
      b.concern && `Query: ${b.concern}`
    ].filter(Boolean).join(" | "),
    link
  };
}

function paymentText(b, amountRupees, paymentId, siteUrl) {
  const link = siteUrl ? `${siteUrl}/admin/bookings/${b._id}` : `booking #${b._id}`;
  return {
    text: [
      `✅ Payment received – ${money(amountRupees)}`,
      `Booking #${b._id} · ${b.serviceName}`,
      `👤 ${b.details.name} · ${b.details.phone}`,
      paymentId ? `Razorpay ID: ${paymentId}` : null,
      siteUrl ? `🔗 ${link}` : null
    ].filter(Boolean).join("\n"),
    summary: `payment of ${money(amountRupees)} received for booking #${b._id}`,
    details: `${b.details.name} (${b.details.phone}), ${b.serviceName}${paymentId ? `, Razorpay ID ${paymentId}` : ""}`,
    link
  };
}

function testAlert(siteUrl) {
  return {
    text: `🔔 Test message from your website (${siteUrl}). WhatsApp booking alerts are working.`,
    summary: "test message",
    details: "WhatsApp booking alerts are working",
    link: `${siteUrl}/admin`
  };
}

module.exports = { notifyAdmin, bookingText, paymentText, testAlert, provider, TEMPLATE_BODY };
