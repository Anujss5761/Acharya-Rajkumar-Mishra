// Data access for PostgreSQL. Rows are mapped to the object shapes the templates use
// (e.g. booking.details.name, user.birth.dob, _id) so views stay database-agnostic.
const { one, many, query } = require("../db");

const BOOKING_STATUSES = ["awaiting_payment", "pending", "confirmed", "completed", "cancelled"];

/* ---------- mappers ---------- */
const toUser = (r) =>
  r && {
    _id: r.id,
    name: r.name,
    email: r.email,
    phone: r.phone,
    passwordHash: r.password_hash,
    role: r.role,
    active: r.active,
    birth: { dob: r.dob, tob: r.tob, pob: r.pob, gender: r.gender, city: r.city || "" },
    lastLoginAt: r.last_login_at,
    createdAt: r.created_at
  };

const toService = (r) =>
  r && {
    _id: r.id,
    name: r.name,
    slug: r.slug,
    icon: r.icon,
    summary: r.summary,
    description: r.description,
    price: Number(r.price) || 0,
    durationMins: r.duration_mins,
    active: r.active,
    featured: r.featured,
    sortOrder: r.sort_order,
    createdAt: r.created_at
  };

const toBooking = (r) =>
  r && {
    _id: r.id,
    user: r.u_name !== undefined && r.u_name !== null ? { _id: r.user_id, name: r.u_name, email: r.u_email, phone: r.u_phone } : r.user_id,
    service: r.service_id,
    serviceName: r.service_name,
    price: Number(r.price) || 0,
    status: r.status,
    paymentStatus: r.payment_status,
    details: { name: r.d_name, email: r.d_email, phone: r.d_phone, dob: r.d_dob, tob: r.d_tob, pob: r.d_pob, gender: r.d_gender, city: r.d_city || "" },
    consultTypes: r.consult_types ? String(r.consult_types).split("|").filter(Boolean) : [],
    consultItems: parseItems(r.consult_items),
    consultedBefore: r.consulted_before || "",
    declaration: Boolean(r.declaration),
    concern: r.concern,
    preferredDate: r.preferred_date,
    preferredMode: r.preferred_mode,
    scheduledAt: r.scheduled_at,
    adminNotes: r.admin_notes,
    createdAt: r.created_at
  };

const toPayment = (r) =>
  r && {
    _id: r.id,
    booking: r.b_service_name !== undefined && r.b_service_name !== null ? { _id: r.booking_id, serviceName: r.b_service_name } : r.booking_id,
    user: r.u_name !== undefined && r.u_name !== null ? { _id: r.user_id, name: r.u_name, email: r.u_email } : r.user_id,
    orderId: r.order_id,
    paymentId: r.payment_id,
    signature: r.signature,
    amount: Number(r.amount) || 0,
    currency: r.currency,
    status: r.status,
    paidAt: r.paid_at,
    createdAt: r.created_at
  };

const toMessage = (r) => r && { _id: r.id, name: r.name, email: r.email, phone: r.phone, topic: r.topic, message: r.message, status: r.status, createdAt: r.created_at };
const toReview = (r) => r && { _id: r.id, user: r.user_id, name: r.name, rating: r.rating, text: r.text, approved: r.approved, createdAt: r.created_at };

function parseItems(s) {
  try {
    const v = JSON.parse(s || "[]");
    return Array.isArray(v) ? v.filter((x) => x && typeof x.name === "string").map((x) => ({ name: x.name, price: Number(x.price) || 0 })) : [];
  } catch {
    return [];
  }
}

/** Parses a positive integer id from a URL/form, or null. */
function toId(v) {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 && n < 2 ** 31 ? n : null;
}

/** Escapes % and _ for ILIKE, then wraps for a contains-search. */
function like(s) {
  return "%" + String(s).replace(/[\\%_]/g, (c) => "\\" + c) + "%";
}

/* ---------- users ---------- */
const Users = {
  byId: async (id) => toUser(await one("SELECT * FROM users WHERE id = $1", [id])),
  byEmail: async (email) => toUser(await one("SELECT * FROM users WHERE email = $1", [email])),
  emailExists: async (email) => Boolean(await one("SELECT id FROM users WHERE email = $1", [email])),
  create: async ({ name, email, phone = "", passwordHash, role = "user" }) =>
    toUser(await one("INSERT INTO users (name, email, phone, password_hash, role) VALUES ($1, $2, $3, $4, $5) RETURNING *", [name, email, phone, passwordHash, role])),
  touchLogin: (id) => query("UPDATE users SET last_login_at = NOW() WHERE id = $1", [id]),
  setPassword: (id, hash) => query("UPDATE users SET password_hash = $2 WHERE id = $1", [id, hash]),
  setRole: (id, role) => query("UPDATE users SET role = $2 WHERE id = $1", [id, role]),
  updateProfile: (id, { name, phone, dob, tob, pob, gender, city = "" }) =>
    query("UPDATE users SET name = $2, phone = $3, dob = $4, tob = $5, pob = $6, gender = $7, city = $8 WHERE id = $1", [id, name, phone, dob, tob, pob, gender, city]),
  saveBirth: (id, { dob, tob, pob, gender, city = "" }) => query("UPDATE users SET dob = $2, tob = $3, pob = $4, gender = $5, city = $6 WHERE id = $1", [id, dob, tob, pob, gender, city]),
  setPhoneIfEmpty: (id, phone) => query("UPDATE users SET phone = $2 WHERE id = $1 AND phone = ''", [id, phone]),
  setAccess: (id, { role, active }) => query("UPDATE users SET role = $2, active = $3 WHERE id = $1", [id, role, active]),
  countByRole: async (role) => (await one("SELECT COUNT(*) AS n FROM users WHERE role = $1", [role])).n,
  list: async ({ search = "", limit, offset }) => {
    const where = search ? "WHERE name ILIKE $1 OR email ILIKE $1 OR phone ILIKE $1" : "";
    const params = search ? [like(search)] : [];
    const rows = await many(`SELECT * FROM users ${where} ORDER BY created_at DESC, id DESC LIMIT ${Number(limit)} OFFSET ${Number(offset)}`, params);
    const total = (await one(`SELECT COUNT(*) AS n FROM users ${where}`, params)).n;
    return { users: rows.map(toUser), total };
  }
};

/* ---------- services ---------- */
const Services = {
  count: async () => (await one("SELECT COUNT(*) AS n FROM services")).n,
  listActive: async ({ featuredFirst = false, limit = 100 } = {}) =>
    (await many(`SELECT * FROM services WHERE active = TRUE ORDER BY ${featuredFirst ? "featured DESC, " : ""}sort_order ASC, id ASC LIMIT ${Number(limit)}`)).map(toService),
  listAll: async () => (await many("SELECT * FROM services ORDER BY sort_order ASC, name ASC")).map(toService),
  bySlug: async (slug, activeOnly = true) =>
    toService(await one(`SELECT * FROM services WHERE slug = $1 ${activeOnly ? "AND active = TRUE" : ""}`, [slug])),
  byId: async (id) => toService(await one("SELECT * FROM services WHERE id = $1", [id])),
  slugTaken: async (slug, exceptId = 0) => Boolean(await one("SELECT id FROM services WHERE slug = $1 AND id <> $2", [slug, exceptId])),
  create: (s) =>
    query(
      "INSERT INTO services (name, slug, icon, summary, description, price, duration_mins, active, featured, sort_order) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",
      [s.name, s.slug, s.icon, s.summary, s.description, s.price, s.durationMins, s.active, s.featured, s.sortOrder]
    ),
  update: (id, s) =>
    query(
      "UPDATE services SET name=$2, slug=$3, icon=$4, summary=$5, description=$6, price=$7, duration_mins=$8, active=$9, featured=$10, sort_order=$11 WHERE id=$1",
      [id, s.name, s.slug, s.icon, s.summary, s.description, s.price, s.durationMins, s.active, s.featured, s.sortOrder]
    ),
  hasBookings: async (id) => Boolean(await one("SELECT id FROM bookings WHERE service_id = $1 LIMIT 1", [id])),
  remove: (id) => query("DELETE FROM services WHERE id = $1", [id])
};

/* ---------- bookings ---------- */
const BOOKING_WITH_USER = "SELECT b.*, u.name AS u_name, u.email AS u_email, u.phone AS u_phone FROM bookings b JOIN users u ON u.id = b.user_id";

const Bookings = {
  create: async (b) =>
    toBooking(
      await one(
        `INSERT INTO bookings (user_id, service_id, service_name, price, status, payment_status, d_name, d_email, d_phone, d_dob, d_tob, d_pob, d_gender, concern, preferred_date, preferred_mode, d_city, consult_types, consulted_before, declaration, consult_items)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21) RETURNING *`,
        [b.user, b.service, b.serviceName, b.price, b.status, b.paymentStatus, b.details.name, b.details.email, b.details.phone, b.details.dob, b.details.tob, b.details.pob, b.details.gender, b.concern, b.preferredDate, b.preferredMode,
         b.details.city || "", (b.consultTypes || []).join("|"), b.consultedBefore || "", Boolean(b.declaration), JSON.stringify(b.consultItems || [])]
      )
    ),
  /** One booking; pass userId to restrict to that user's own bookings. */
  get: async (id, userId = null) =>
    toBooking(userId ? await one("SELECT * FROM bookings WHERE id = $1 AND user_id = $2", [id, userId]) : await one(`${BOOKING_WITH_USER} WHERE b.id = $1`, [id])),
  forUser: async (userId, limit = 200) => (await many(`SELECT * FROM bookings WHERE user_id = $1 ORDER BY created_at DESC, id DESC LIMIT ${Number(limit)}`, [userId])).map(toBooking),
  recent: async (limit = 8) => (await many(`SELECT * FROM bookings ORDER BY created_at DESC, id DESC LIMIT ${Number(limit)}`)).map(toBooking),
  list: async ({ status = "", search = "", limit, offset }) => {
    const conds = [];
    const params = [];
    if (status) {
      params.push(status);
      conds.push(`status = $${params.length}`);
    }
    if (search) {
      params.push(like(search));
      const n = params.length;
      conds.push(`(d_name ILIKE $${n} OR d_phone ILIKE $${n} OR d_email ILIKE $${n} OR service_name ILIKE $${n})`);
    }
    const where = conds.length ? "WHERE " + conds.join(" AND ") : "";
    const rows = await many(`SELECT * FROM bookings ${where} ORDER BY created_at DESC, id DESC LIMIT ${Number(limit)} OFFSET ${Number(offset)}`, params);
    const total = (await one(`SELECT COUNT(*) AS n FROM bookings ${where}`, params)).n;
    return { bookings: rows.map(toBooking), total };
  },
  statusCounts: async () => {
    const rows = await many("SELECT status, COUNT(*) AS n FROM bookings GROUP BY status");
    return Object.fromEntries(rows.map((r) => [r.status, Number(r.n)]));
  },
  setStatus: (id, status) => query("UPDATE bookings SET status = $2 WHERE id = $1", [id, status]),
  adminUpdate: (id, { status, paymentStatus, scheduledAt, adminNotes }) =>
    query("UPDATE bookings SET status = $2, payment_status = $3, scheduled_at = $4, admin_notes = $5 WHERE id = $1", [id, status, paymentStatus, scheduledAt, adminNotes]),
  markPaid: async (id) => {
    await query("UPDATE bookings SET payment_status = 'paid' WHERE id = $1", [id]);
    // Leave "awaiting payment" without overriding a status the admin already set.
    await query("UPDATE bookings SET status = 'pending' WHERE id = $1 AND status = 'awaiting_payment'", [id]);
  }
};

/* ---------- consultation types (each with its own price) ---------- */
const toType = (r) => r && { _id: r.id, name: r.name, price: Number(r.price) || 0, active: r.active, sortOrder: r.sort_order };

const ConsultTypes = {
  count: async () => (await one("SELECT COUNT(*) AS n FROM consult_types")).n,
  listActive: async () => (await many("SELECT * FROM consult_types WHERE active = TRUE ORDER BY sort_order ASC, id ASC")).map(toType),
  listAll: async () => (await many("SELECT * FROM consult_types ORDER BY sort_order ASC, id ASC")).map(toType),
  byId: async (id) => toType(await one("SELECT * FROM consult_types WHERE id = $1", [id])),
  nameTaken: async (name, exceptId = 0) => Boolean(await one("SELECT id FROM consult_types WHERE LOWER(name) = LOWER($1) AND id <> $2", [name, exceptId])),
  create: ({ name, price = 0, active = true, sortOrder = 0 }) =>
    query("INSERT INTO consult_types (name, price, active, sort_order) VALUES ($1,$2,$3,$4)", [name, price, active, sortOrder]),
  update: (id, { name, price, active, sortOrder }) =>
    query("UPDATE consult_types SET name = $2, price = $3, active = $4, sort_order = $5 WHERE id = $1", [id, name, price, active, sortOrder]),
  remove: (id) => query("DELETE FROM consult_types WHERE id = $1", [id]),
  /** Lowest price above ₹0 among active types, or 0. */
  minPrice: async () => Number((await one("SELECT MIN(price) AS m FROM consult_types WHERE active = TRUE AND price > 0")).m) || 0
};

/* ---------- chat & calls ---------- */
const MSG_SELECT = `SELECT m.*, f.filename AS f_name, f.mime AS f_mime, f.size AS f_size
  FROM chat_messages m LEFT JOIN booking_files f ON f.id = m.file_id`;

const toMsg = (r) =>
  r && {
    _id: r.id,
    booking: r.booking_id,
    role: r.sender_role,
    body: r.body,
    file: r.file_id ? { _id: r.file_id, filename: r.f_name || "file", mime: r.f_mime || "", size: r.f_size || 0 } : null,
    readAt: r.read_at,
    createdAt: r.created_at
  };

function inList(ids, start = 1) {
  return ids.map((_, i) => `$${i + start}`).join(", ");
}

const Chat = {
  add: async ({ bookingId, role, senderId = null, body = "", fileId = null }) => {
    const r = await one("INSERT INTO chat_messages (booking_id, sender_role, sender_id, body, file_id) VALUES ($1,$2,$3,$4,$5) RETURNING id", [bookingId, role, senderId, body, fileId]);
    return toMsg(await one(`${MSG_SELECT} WHERE m.id = $1`, [r.id]));
  },
  list: async (bookingId, limit = 300) =>
    (await many(`${MSG_SELECT} WHERE m.booking_id = $1 ORDER BY m.id DESC LIMIT ${Number(limit)}`, [bookingId])).map(toMsg).reverse(),
  count: async (bookingId) => (await one("SELECT COUNT(*) AS n FROM chat_messages WHERE booking_id = $1", [bookingId])).n,
  /** Marks the other side's messages as read; returns how many changed. */
  markRead: async (bookingId, readerRole) => {
    const other = readerRole === "admin" ? "user" : "admin";
    const r = await query("UPDATE chat_messages SET read_at = NOW() WHERE booking_id = $1 AND sender_role = $2 AND read_at IS NULL", [bookingId, other]);
    return r.rowCount || 0;
  },
  unreadForUser: async (userId) => {
    const rows = await many(
      `SELECT m.booking_id AS b, COUNT(*) AS n FROM chat_messages m JOIN bookings b ON b.id = m.booking_id
       WHERE b.user_id = $1 AND m.sender_role = 'admin' AND m.read_at IS NULL GROUP BY m.booking_id`,
      [userId]
    );
    const byBooking = Object.fromEntries(rows.map((r) => [r.b, Number(r.n)]));
    return { byBooking, total: rows.reduce((s, r) => s + Number(r.n), 0) };
  },
  unreadForAdmin: async () => Number((await one("SELECT COUNT(*) AS n FROM chat_messages WHERE sender_role = 'user' AND read_at IS NULL")).n) || 0,
  /** Conversations for the admin inbox, newest activity first. */
  inbox: async (limit = 100) => {
    const agg = await many(
      `SELECT booking_id, MAX(id) AS last_id, SUM(CASE WHEN sender_role = 'user' AND read_at IS NULL THEN 1 ELSE 0 END) AS unread
       FROM chat_messages GROUP BY booking_id`
    );
    if (!agg.length) return [];
    agg.sort((a, b) => b.last_id - a.last_id);
    const top = agg.slice(0, limit);
    const lastIds = top.map((a) => a.last_id);
    const bookingIds = top.map((a) => a.booking_id);
    const msgs = await many(`${MSG_SELECT} WHERE m.id IN (${inList(lastIds)})`, lastIds);
    const books = await many(`SELECT * FROM bookings WHERE id IN (${inList(bookingIds)})`, bookingIds);
    const msgBy = new Map(msgs.map((m) => [m.id, toMsg(m)]));
    const bookBy = new Map(books.map((b) => [b.id, toBooking(b)]));
    return top.map((a) => ({ booking: bookBy.get(a.booking_id), last: msgBy.get(a.last_id), unread: Number(a.unread) || 0 })).filter((x) => x.booking);
  }
};

const Calls = {
  create: async ({ bookingId, kind, startedBy }) => (await one("INSERT INTO calls (booking_id, kind, started_by) VALUES ($1,$2,$3) RETURNING id", [bookingId, kind, startedBy])).id,
  answered: (id) => query("UPDATE calls SET status = 'answered', answered_at = NOW() WHERE id = $1", [id]),
  finish: (id, status) => query("UPDATE calls SET status = $2, ended_at = NOW() WHERE id = $1", [id, status]),
  get: async (id) => one("SELECT * FROM calls WHERE id = $1", [id])
};

/* ---------- settings & push subscriptions ---------- */
const Settings = {
  get: async (key) => {
    const r = await one("SELECT value FROM settings WHERE key = $1", [key]);
    return r ? r.value : null;
  },
  set: async (key, value) => {
    const r = await query("UPDATE settings SET value = $2 WHERE key = $1", [key, String(value)]);
    if (!r.rowCount) await query("INSERT INTO settings (key, value) VALUES ($1, $2)", [key, String(value)]);
  }
};

const PushSubs = {
  save: async (userId, sub, userAgent = "") => {
    await query("DELETE FROM push_subscriptions WHERE endpoint = $1", [sub.endpoint]);
    await query("INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, user_agent) VALUES ($1,$2,$3,$4,$5)", [userId, sub.endpoint, sub.keys.p256dh, sub.keys.auth, String(userAgent).slice(0, 200)]);
  },
  remove: (endpoint, userId = null) =>
    userId ? query("DELETE FROM push_subscriptions WHERE endpoint = $1 AND user_id = $2", [endpoint, userId]) : query("DELETE FROM push_subscriptions WHERE endpoint = $1", [endpoint]),
  forUser: async (userId) => many("SELECT * FROM push_subscriptions WHERE user_id = $1", [userId]),
  forAdmins: async () => many("SELECT s.* FROM push_subscriptions s JOIN users u ON u.id = s.user_id WHERE u.role = 'admin' AND u.active = TRUE"),
  countForUser: async (userId) => Number((await one("SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id = $1", [userId])).n) || 0
};

/* ---------- uploaded files ---------- */
const FILE_META = "id, booking_id, kind, filename, mime, size, created_at";
const toFile = (r) => r && { _id: r.id, booking: r.booking_id, kind: r.kind, filename: r.filename, mime: r.mime, size: r.size, createdAt: r.created_at };

const Files = {
  add: (bookingId, f) => query("INSERT INTO booking_files (booking_id, kind, filename, mime, size, data) VALUES ($1,$2,$3,$4,$5,$6)", [bookingId, f.kind, f.filename, f.mime, f.size, f.data]),
  forBooking: async (bookingId) => (await many(`SELECT ${FILE_META} FROM booking_files WHERE booking_id = $1 AND kind <> 'chat' ORDER BY id`, [bookingId])).map(toFile),
  addReturningId: async (bookingId, f) =>
    (await one("INSERT INTO booking_files (booking_id, kind, filename, mime, size, data) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id", [bookingId, f.kind, f.filename, f.mime, f.size, f.data])).id,
  /** File with its bytes; pass userId to restrict to that user's own bookings. */
  get: async (fileId, bookingId, userId = null) => {
    const r = userId
      ? await one("SELECT f.* FROM booking_files f JOIN bookings b ON b.id = f.booking_id WHERE f.id = $1 AND f.booking_id = $2 AND b.user_id = $3", [fileId, bookingId, userId])
      : await one("SELECT * FROM booking_files WHERE id = $1 AND booking_id = $2", [fileId, bookingId]);
    return r && { ...toFile(r), data: r.data };
  }
};

/* ---------- payments ---------- */
const PAYMENT_FULL = `SELECT p.*, u.name AS u_name, u.email AS u_email, b.service_name AS b_service_name
  FROM payments p JOIN users u ON u.id = p.user_id JOIN bookings b ON b.id = p.booking_id`;

const Payments = {
  create: ({ booking, user, orderId, amount, currency = "INR" }) =>
    query("INSERT INTO payments (booking_id, user_id, order_id, amount, currency) VALUES ($1,$2,$3,$4,$5)", [booking, user, orderId, amount, currency]),
  byOrder: async (orderId, userId = null) =>
    toPayment(userId ? await one("SELECT * FROM payments WHERE order_id = $1 AND user_id = $2", [orderId, userId]) : await one("SELECT * FROM payments WHERE order_id = $1", [orderId])),
  /** Returns true if this call changed the payment to paid (false if it already was). */
  markPaid: async (orderId, paymentId, signature) =>
    ((await query("UPDATE payments SET status = 'paid', payment_id = $2, signature = $3, paid_at = NOW() WHERE order_id = $1 AND status <> 'paid'", [orderId, paymentId, signature || ""])).rowCount || 0) > 0,
  markFailed: (orderId, userId) => query("UPDATE payments SET status = 'failed' WHERE order_id = $1 AND user_id = $2 AND status = 'created'", [orderId, userId]),
  forBooking: async (bookingId) => (await many("SELECT * FROM payments WHERE booking_id = $1 ORDER BY created_at DESC, id DESC", [bookingId])).map(toPayment),
  forUser: async (userId, { paidOnly = false, limit = 200 } = {}) =>
    (await many(`${PAYMENT_FULL} WHERE p.user_id = $1 ${paidOnly ? "AND p.status = 'paid'" : ""} ORDER BY p.created_at DESC, p.id DESC LIMIT ${Number(limit)}`, [userId])).map(toPayment),
  totalPaidByUser: async (userId) => (await one("SELECT COALESCE(SUM(amount), 0) AS s FROM payments WHERE user_id = $1 AND status = 'paid'", [userId])).s,
  totals: async (since = null) => {
    const r = since
      ? await one("SELECT COALESCE(SUM(amount), 0) AS s, COUNT(*) AS n FROM payments WHERE status = 'paid' AND paid_at >= $1", [since])
      : await one("SELECT COALESCE(SUM(amount), 0) AS s, COUNT(*) AS n FROM payments WHERE status = 'paid'");
    return { sum: Number(r.s) || 0, n: Number(r.n) || 0 };
  },
  paidSince: async (since) => (await many("SELECT amount, paid_at FROM payments WHERE status = 'paid' AND paid_at >= $1", [since])).map((r) => ({ amount: Number(r.amount), paidAt: r.paid_at })),
  list: async ({ status, from = null, to = null, limit, offset }) => {
    const params = [status];
    let where = "WHERE p.status = $1";
    if (from && to) {
      params.push(from, to);
      where += " AND p.created_at >= $2 AND p.created_at < $3";
    }
    const rows = await many(`${PAYMENT_FULL} ${where} ORDER BY p.created_at DESC, p.id DESC LIMIT ${Number(limit)} OFFSET ${Number(offset)}`, params);
    const agg = await one(`SELECT COUNT(*) AS n, COALESCE(SUM(p.amount), 0) AS s FROM payments p ${where}`, params);
    return { payments: rows.map(toPayment), total: Number(agg.n), sum: Number(agg.s) };
  }
};

/* ---------- messages ---------- */
const Messages = {
  create: (m) => query("INSERT INTO messages (name, email, phone, topic, message) VALUES ($1,$2,$3,$4,$5)", [m.name, m.email, m.phone, m.topic, m.message]),
  countNew: async () => (await one("SELECT COUNT(*) AS n FROM messages WHERE status = 'new'")).n,
  list: async ({ status = "", limit, offset }) => {
    const where = status ? "WHERE status = $1" : "";
    const params = status ? [status] : [];
    const rows = await many(`SELECT * FROM messages ${where} ORDER BY created_at DESC, id DESC LIMIT ${Number(limit)} OFFSET ${Number(offset)}`, params);
    const total = (await one(`SELECT COUNT(*) AS n FROM messages ${where}`, params)).n;
    return { messages: rows.map(toMessage), total };
  },
  setStatus: (id, status) => query("UPDATE messages SET status = $2 WHERE id = $1", [id, status]),
  remove: (id) => query("DELETE FROM messages WHERE id = $1", [id])
};

/* ---------- reviews ---------- */
const Reviews = {
  create: (r) => query("INSERT INTO reviews (user_id, name, rating, text) VALUES ($1,$2,$3,$4)", [r.user, r.name, r.rating, r.text]),
  approved: async (limit = 100) => (await many(`SELECT * FROM reviews WHERE approved = TRUE ORDER BY created_at DESC, id DESC LIMIT ${Number(limit)}`)).map(toReview),
  all: async () => (await many("SELECT * FROM reviews ORDER BY approved ASC, created_at DESC, id DESC")).map(toReview),
  countPending: async () => (await one("SELECT COUNT(*) AS n FROM reviews WHERE approved = FALSE")).n,
  setApproved: (id, approved) => query("UPDATE reviews SET approved = $2 WHERE id = $1", [id, approved]),
  remove: (id) => query("DELETE FROM reviews WHERE id = $1", [id])
};

module.exports = { BOOKING_STATUSES, toId, Users, Services, ConsultTypes, Bookings, Files, Chat, Calls, Settings, PushSubs, Payments, Messages, Reviews };
