// Who may chat / be called for a booking.
const CLOSED = ["completed", "cancelled"];

/** The client may send messages and receive calls once the booking is paid or confirmed, until it is completed/cancelled. */
function clientCanChat(b) {
  return Boolean(b) && !CLOSED.includes(b.status) && (b.paymentStatus === "paid" || b.status === "confirmed");
}

/** Admins can always write (e.g. a follow-up after completion) except on cancelled bookings. */
function adminCanChat(b) {
  return Boolean(b) && b.status !== "cancelled";
}

const ownerId = (b) => Number(b && typeof b.user === "object" && b.user ? b.user._id : b && b.user);

function canSend(user, b) {
  if (!user || !b) return false;
  if (user.role === "admin") return adminCanChat(b);
  return ownerId(b) === Number(user._id) && clientCanChat(b);
}

function canView(user, b) {
  if (!user || !b) return false;
  return user.role === "admin" || ownerId(b) === Number(user._id);
}

function fmtDuration(sec) {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, "0")}`;
}

module.exports = { clientCanChat, adminCanChat, canSend, canView, ownerId, fmtDuration };
