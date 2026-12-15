const STATUS_LABELS = {
  awaiting_payment: "Awaiting payment",
  pending: "Pending",
  confirmed: "Confirmed",
  completed: "Completed",
  cancelled: "Cancelled",
  unpaid: "Unpaid",
  paid: "Paid",
  not_required: "Fee on request",
  failed: "Failed",
  refunded: "Refunded",
  created: "Started",
  new: "New",
  read: "Read",
  replied: "Replied"
};

const MODE_LABELS = { phone: "Phone call", whatsapp: "WhatsApp chat", video: "Video call", in_person: "In person" };
const FORM_MODES = ["phone", "whatsapp", "video"];

const CONSULT_TYPES = [
  "Marriage / Relationship",
  "Career / Job",
  "Business Growth",
  "Finance / Money",
  "Health",
  "Education",
  "Family Issues",
  "Property",
  "Foreign Travel",
  "Spiritual Guidance",
  "Other"
];

function money(rupees) {
  const n = Number(rupees) || 0;
  return "₹" + n.toLocaleString("en-IN", { maximumFractionDigits: 2 });
}

function fmtDate(d, withTime = false) {
  if (!d) return "—";
  const date = new Date(d);
  if (isNaN(date)) return String(d);
  const opts = { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" };
  if (withTime) Object.assign(opts, { hour: "numeric", minute: "2-digit" });
  return date.toLocaleString("en-IN", opts);
}

function slugify(s) {
  return String(s || "")
    .toLowerCase()
    .trim()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

function escapeRegex(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const str = (v, max = 500) => String(v == null ? "" : v).trim().slice(0, max);

function isEmail(v) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(v || ""));
}

function isPhone(v) {
  return /^[+0-9 ()-]{7,20}$/.test(String(v || ""));
}

const FILE_LABELS = { kundli: "Previous kundli", leftHand: "Left hand", rightHand: "Right hand", photo: "Recent photo" };

/** Public address of the site, for links in WhatsApp messages and notifications. */
function siteUrl(req) {
  if (process.env.SITE_URL) return process.env.SITE_URL.replace(/\/+$/, "");
  return req ? `${req.protocol}://${req.get("host")}` : "";
}

module.exports = { siteUrl, FILE_LABELS, STATUS_LABELS, MODE_LABELS, FORM_MODES, CONSULT_TYPES, money, fmtDate, slugify, escapeRegex, str, isEmail, isPhone };
