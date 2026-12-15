// Renders every template with sample data. Usage: node test/render-all.js [outDir]
// Writes static HTML (for a design preview) when outDir is given.
const path = require("path");
const fs = require("fs");
const ejs = require("ejs");
const helpers = require("../src/lib/helpers");

const VIEWS = path.join(__dirname, "..", "views");
const out = process.argv[2];
const id = (n) => "65a1b2c3d4e5f6a7b8c9d0" + String(n).padStart(2, "0");
const now = Date.now();
const day = 864e5;

const services = require("../src/lib/seed").DEFAULT_SERVICES.map(([name, icon, summary, featured], i) => ({
  _id: id(i), name, icon, summary, description: summary, featured, active: true, sortOrder: i,
  slug: name.toLowerCase().replace(/[^a-z0-9]+/g, "-"), durationMins: 45,
  price: [2100, 1100, 1500, 1100, 2100, 0, 501, 0, 0, 0, 0, 0][i]
}));
const user = { _id: id(90), name: "Priya Sharma", email: "priya@example.com", phone: "+91 98765 43210", role: "user", active: true, createdAt: new Date(now - 40 * day), lastLoginAt: new Date(), birth: { dob: "1996-04-12", tob: "06:45", pob: "Lucknow, Uttar Pradesh", gender: "Female" } };
const admin = { ...user, _id: id(91), name: "Admin", email: "admin@example.com", role: "admin" };
const details = { name: "Priya Sharma", email: "priya@example.com", phone: "+91 98765 43210", dob: "1996-04-12", tob: "06:45", pob: "Lucknow, Uttar Pradesh, India", gender: "Female", city: "Kanpur" };
const types = require("../src/lib/helpers").CONSULT_TYPES.map((name, i) => ({ _id: 100 + i, name, price: [1100, 1500, 2100, 1500, 800, 800, 1100, 1500, 1100, 1100, 0][i], active: true, sortOrder: i }));
const mins = (m) => new Date(now - m * 60000);
const chatMsgs = [
  { _id: 1, role: "user", body: "Namaste Acharya ji 🙏 I have paid for the consultation. When can we talk?", file: null, readAt: mins(50), createdAt: mins(52) },
  { _id: 2, role: "admin", body: "Namaste Priya ji. I have seen your kundli and palm photos. Can you share a clear photo of your right palm in daylight?", file: null, readAt: mins(40), createdAt: mins(45) },
  { _id: 3, role: "user", body: "Sure, here it is", file: { _id: 3, filename: "right.jpg", mime: "image/jpeg", size: 240000 }, readAt: mins(38), createdAt: mins(39) },
  { _id: 4, role: "system", body: "Video call · 18:42", file: null, readAt: null, createdAt: mins(20) },
  { _id: 5, role: "admin", body: "Remedies as discussed are in this PDF.", file: { _id: 9, filename: "remedies.pdf", mime: "application/pdf", size: 120000 }, readAt: null, createdAt: mins(5) }
];
const files = [
  { _id: 1, kind: "kundli", filename: "kundli.pdf", mime: "application/pdf", size: 412000 },
  { _id: 2, kind: "leftHand", filename: "left.jpg", mime: "image/jpeg", size: 238000 },
  { _id: 3, kind: "rightHand", filename: "right.jpg", mime: "image/jpeg", size: 251000 }
];
const mk = (i, s, st, ps, extra = {}) => ({ _id: id(10 + i), user, serviceName: s.name, service: s._id, price: s.price, status: st, paymentStatus: ps, details, concern: "When will my career become stable? Is a job change good this year?", preferredDate: new Date(now + 3 * day).toISOString().slice(0, 10), preferredMode: "whatsapp", consultTypes: ["Career / Job", "Finance / Money"], consultItems: [{ name: "Career / Job", price: 1500 }, { name: "Finance / Money", price: 1500 }], consultedBefore: "No", declaration: true, createdAt: new Date(now - i * day), adminNotes: "", ...extra });
const bookings = [
  mk(0, services[0], "awaiting_payment", "unpaid"),
  mk(1, services[2], "pending", "paid"),
  mk(2, services[1], "confirmed", "paid", { scheduledAt: new Date(now + 2 * day) }),
  mk(3, services[5], "pending", "not_required"),
  mk(4, services[3], "completed", "paid", { scheduledAt: new Date(now - 6 * day) }),
  mk(5, services[6], "cancelled", "unpaid")
];
const payments = [
  { _id: id(40), booking: bookings[1], user, orderId: "order_PxA12bC3dE4fG5", paymentId: "pay_PxA19hJ2kL3mN4", amount: 150000, status: "paid", createdAt: new Date(now - day), paidAt: new Date(now - day) },
  { _id: id(41), booking: bookings[2], user, orderId: "order_PwZ98yX7wV6uT5", paymentId: "pay_PwZ99sR8qP7oN6", amount: 110000, status: "paid", createdAt: new Date(now - 2 * day), paidAt: new Date(now - 2 * day) },
  { _id: id(42), booking: bookings[0], user, orderId: "order_PvY11aB2cD3eF4", paymentId: "", amount: 210000, status: "created", createdAt: new Date(now) }
];
const reviews = [
  { _id: id(60), name: "Rohit V.", rating: 5, text: "Very calm and clear guidance about my job change. The remedies were simple to follow.", approved: true, createdAt: new Date(now - 9 * day) },
  { _id: id(61), name: "Sunita M.", rating: 4, text: "Kundli matching for my daughter was explained patiently and in detail.", approved: false, createdAt: new Date(now - 2 * day) }
];
const messages = [
  { _id: id(70), name: "Amit K.", email: "amit@example.com", phone: "9876500000", topic: "Payment", message: "Can I pay by UPI directly?", status: "new", createdAt: new Date(now - 3600e3) },
  { _id: id(71), name: "Neha", email: "", phone: "9988776655", topic: "Marriage", message: "Need kundli matching for next month.", status: "replied", createdAt: new Date(now - 3 * day) }
];
const months = ["Jul", "Aug", "Sep", "Oct", "Nov", "Dec"].map((label, i) => ({ label, sum: [6200, 9800, 7400, 12100, 15300, 8700][i] }));

const base = (pathName, currentUser, extra = {}) => ({
  ...helpers, asset: (p) => p, unreadChats: 2, path: pathName, query: {}, csrfToken: "test-token", flash: [], currentUser,
  razorpayKeyId: "rzp_live_U9viMkLgCd1GUt",
  site: { name: "Acharya Rajkumar Mishra", phone: "+91 90448 80666", whatsapp: "919044880666", email: "hello@acharyarajkumarmishra.com", city: "Kanpur, Uttar Pradesh", since: 2010 },
  ...extra
});

const pages = {
  "home": ["pages/home", base("/", null, { title: "Vedic Astrologer in Kanpur", services: services.slice(0, 8), reviews: reviews.slice(0, 1), fromPrice: 800 })],
  "about": ["pages/about", base("/about", null, { title: "About Acharya ji" })],
  "services": ["pages/services", base("/services", null, { title: "Services & Fees", services, types, fromPrice: 800 })],
  "service": ["pages/service", base("/services/kundli-dosh", null, { title: "Kundli Dosh", service: services[0], fromPrice: 800 })],
  "contact": ["pages/contact", base("/contact", null, { title: "Contact", form: {}, errors: [] })],
  "reviews": ["pages/reviews", base("/reviews", user, { title: "Reviews", reviews: reviews.slice(0, 1) })],
  "login": ["pages/login", base("/login", null, { title: "Log in", form: {}, errors: ["Incorrect email or password."] })],
  "register": ["pages/register", base("/register", null, { title: "Create account", form: {} })],
  "error": ["pages/error", base("/x", null, { title: "Page not found", message: "The page you are looking for doesn't exist." })],
  "account": ["account/dashboard", base("/account", user, { title: "My account", bookings: bookings.slice(0, 5), payments: payments.slice(0, 2), birthDone: true, flash: [{ type: "success", text: "Payment successful! Acharya ji's team will contact you to confirm your consultation time." }] })],
  "account-bookings": ["account/bookings", base("/account/bookings", user, { title: "My bookings", bookings, payments })],
  "account-booking-pay": ["account/booking", base("/account/bookings/x", user, { title: bookings[0].serviceName, booking: bookings[0], payments: [payments[2]], files })],
  "account-booking": ["account/booking", base("/account/bookings/y", user, { title: bookings[2].serviceName, booking: bookings[2], payments: [payments[1]], files })],
  "account-book": ["account/book", base("/account/book/kundli-dosh", user, { title: "Book: Kundli Dosh", service: services[0], types, form: { ...details, consultTypes: ["Career / Job", "Health"], preferredMode: "", saveBirth: true } })],
  "account-profile": ["account/profile", base("/account/profile", user, { title: "My profile", form: { ...user, ...user.birth } })],
  "admin": ["admin/dashboard", base("/admin", admin, { title: "Dashboard", stats: { revenue: 59500, paidCount: 41, monthRevenue: 8700, pending: 3, confirmed: 2, awaiting: 1, newMessages: 1, pendingReviews: 1, users: 37 }, months, maxMonth: 15300, recent: bookings })],
  "admin-bookings": ["admin/bookings", base("/admin/bookings", admin, { title: "Bookings", bookings, total: 6, p: 1, pages: 1, status: "", search: "", statuses: require("../src/models").BOOKING_STATUSES })],
  "admin-booking": ["admin/booking", base("/admin/bookings/x", admin, { title: "Booking", booking: bookings[2], payments: [payments[1]], files, statuses: require("../src/models").BOOKING_STATUSES })],
  "admin-payments": ["admin/payments", base("/admin/payments", admin, { title: "Payments", payments: payments.slice(0, 2), total: 2, p: 1, pages: 1, status: "paid", month: "", sum: 2600 })],
  "admin-services": ["admin/services", base("/admin/services", admin, { title: "Services & prices", services })],
  "admin-service-form": ["admin/service-form", base("/admin/services/x", admin, { title: "Edit Kundli Dosh", service: services[0], isNew: false })],
  "admin-consult-types": ["admin/consult-types", base("/admin/consult-types", admin, { title: "Consultation types & prices", types })],
  "chat-user": ["chat/room", base("/account/bookings/x/chat", user, { title: "Chat with Acharya ji", booking: bookings[2], messages: chatMsgs, asAdmin: false, canSendNow: true, callsOpen: true })],
  "chat-user-closed": ["chat/room", base("/account/bookings/y/chat", user, { title: "Chat with Acharya ji", booking: bookings[0], messages: [], asAdmin: false, canSendNow: false, callsOpen: false })],
  "chat-admin": ["chat/room", base("/admin/chats/x", admin, { title: "Chat · Priya Sharma", booking: { ...bookings[2], user: { _id: user._id, name: user.name, email: user.email } }, messages: chatMsgs, asAdmin: true, canSendNow: true, callsOpen: true })],
  "admin-chats": ["admin/chats", base("/admin/chats", admin, { title: "Chats", threads: [{ booking: bookings[2], last: chatMsgs[4], unread: 0 }, { booking: { ...bookings[1], details: { ...details, name: "Rohit Verma" } }, last: chatMsgs[0], unread: 2 }] })],
  "admin-settings": ["admin/settings", base("/admin/settings", admin, { title: "Notifications & settings", waProvider: "none", waTemplate: require("../src/lib/whatsapp").TEMPLATE_BODY, waTemplateName: "website_alert", turnProvider: "metered", devices: 1 })],
  "admin-users": ["admin/users", base("/admin/users", admin, { title: "Users", users: [user, admin], total: 2, p: 1, pages: 2, search: "", query: { q: "" } })],
  "admin-user": ["admin/user", base("/admin/users/x", admin, { title: user.name, u: user, bookings, totalPaid: 2600 })],
  "admin-messages": ["admin/messages", base("/admin/messages", admin, { title: "Messages", messages, total: 2, p: 1, pages: 1, status: "" })],
  "admin-reviews": ["admin/reviews", base("/admin/reviews", admin, { title: "Reviews", reviews })]
};

let failed = 0;
for (const [name, [view, locals]] of Object.entries(pages)) {
  try {
    const html = ejs.render(fs.readFileSync(path.join(VIEWS, view + ".ejs"), "utf8"), locals, { filename: path.join(VIEWS, view + ".ejs") });
    if (out) {
      fs.mkdirSync(out, { recursive: true });
      fs.writeFileSync(path.join(out, name + ".html"), html);
    }
    console.log("ok   ", name.padEnd(22), (html.length / 1024).toFixed(1) + " KB");
  } catch (e) {
    failed++;
    console.log("FAIL ", name, "\n", e.message.split("\n").slice(0, 12).join("\n"));
  }
}
const covered = new Set(Object.values(pages).map((p) => p[0]));
const all = [];
for (const d of ["pages", "account", "admin", "chat"]) for (const f of fs.readdirSync(path.join(VIEWS, d))) all.push(`${d}/${f.replace(".ejs", "")}`);
const missing = all.filter((v) => !covered.has(v));
console.log(missing.length ? "NOT COVERED: " + missing.join(", ") : `All ${all.length} templates covered.`);
process.exit(failed ? 1 : 0);
