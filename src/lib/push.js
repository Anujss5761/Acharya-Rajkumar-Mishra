// App notifications (Web Push). Works in Chrome/Edge/Firefox on Android and desktop, inside the
// Android app, and on iPhone when the site is added to the Home Screen (iOS 16.4+).
// The VAPID keys are created automatically on first start and kept in the database
// (or set VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY yourself).
const webpush = require("web-push");
const { Settings, PushSubs } = require("../models");

let keys = null;
let sender = (sub, payload, opts) => webpush.sendNotification(sub, payload, opts);

async function init() {
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    keys = { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY };
  } else {
    const pub = await Settings.get("vapid_public");
    const priv = await Settings.get("vapid_private");
    if (pub && priv) keys = { publicKey: pub, privateKey: priv };
    else {
      keys = webpush.generateVAPIDKeys();
      await Settings.set("vapid_public", keys.publicKey);
      await Settings.set("vapid_private", keys.privateKey);
    }
  }
  const contact = process.env.SITE_EMAIL || "hello@acharyarajkumarmishra.com";
  webpush.setVapidDetails(`mailto:${contact}`, keys.publicKey, keys.privateKey);
  return keys.publicKey;
}

const publicKey = () => (keys ? keys.publicKey : null);

/**
 * payload: { title, body, url, tag, kind: "message" | "call" | "booking" | "payment" | "update", requireInteraction }
 * Returns how many devices accepted it. Dead subscriptions (uninstalled app, blocked) are removed.
 */
async function sendTo(subs, payload) {
  if (!keys || !subs.length) return 0;
  const data = JSON.stringify({ icon: "/icons/icon-192.png", badge: "/icons/favicon-48.png", ...payload });
  const opts = { TTL: payload.kind === "call" ? 60 : 24 * 3600, urgency: payload.kind === "call" || payload.kind === "message" ? "high" : "normal" };
  let sent = 0;
  await Promise.all(
    subs.map(async (s) => {
      try {
        await sender({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, data, opts);
        sent++;
      } catch (err) {
        if (err && (err.statusCode === 404 || err.statusCode === 410)) await PushSubs.remove(s.endpoint);
        else console.error("Push failed:", err && (err.statusCode || err.message));
      }
    })
  );
  return sent;
}

async function toUser(userId, payload) {
  try {
    return await sendTo(await PushSubs.forUser(userId), payload);
  } catch (e) {
    console.error("Push error", e.message);
    return 0;
  }
}

async function toAdmins(payload) {
  try {
    return await sendTo(await PushSubs.forAdmins(), payload);
  } catch (e) {
    console.error("Push error", e.message);
    return 0;
  }
}

/** Tests replace the network send. */
function _setSender(fn) {
  sender = fn;
}

module.exports = { init, publicKey, toUser, toAdmins, _setSender };
