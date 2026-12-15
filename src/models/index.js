const mongoose = require("mongoose");
const { Schema } = mongoose;

/* ---------- User ---------- */
const birthSchema = new Schema(
  {
    dob: { type: String, trim: true, default: "" }, // YYYY-MM-DD
    tob: { type: String, trim: true, default: "" }, // HH:MM
    pob: { type: String, trim: true, default: "" },
    gender: { type: String, enum: ["", "Male", "Female", "Other"], default: "" }
  },
  { _id: false }
);

const userSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true, maxlength: 120 },
    phone: { type: String, trim: true, maxlength: 20, default: "" },
    passwordHash: { type: String, required: true },
    role: { type: String, enum: ["user", "admin"], default: "user", index: true },
    active: { type: Boolean, default: true },
    birth: { type: birthSchema, default: () => ({}) },
    lastLoginAt: Date
  },
  { timestamps: true }
);

/* ---------- Service ---------- */
const serviceSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
    icon: { type: String, default: "✦", maxlength: 4 },
    summary: { type: String, trim: true, maxlength: 200, default: "" },
    description: { type: String, trim: true, maxlength: 3000, default: "" },
    price: { type: Number, min: 0, default: 0 }, // rupees; 0 = fee on request, no online payment
    durationMins: { type: Number, min: 0, default: 0 },
    active: { type: Boolean, default: true, index: true },
    featured: { type: Boolean, default: false },
    sortOrder: { type: Number, default: 0 }
  },
  { timestamps: true }
);

/* ---------- Booking ---------- */
const BOOKING_STATUSES = ["awaiting_payment", "pending", "confirmed", "completed", "cancelled"];
const bookingSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    service: { type: Schema.Types.ObjectId, ref: "Service", required: true },
    serviceName: { type: String, required: true },
    price: { type: Number, min: 0, default: 0 }, // rupees, copied at booking time
    status: { type: String, enum: BOOKING_STATUSES, default: "pending", index: true },
    paymentStatus: { type: String, enum: ["unpaid", "paid", "not_required", "failed", "refunded"], default: "unpaid" },
    details: {
      name: String,
      email: String,
      phone: String,
      dob: String,
      tob: String,
      pob: String,
      gender: String
    },
    concern: { type: String, maxlength: 1500, default: "" },
    preferredDate: { type: String, default: "" },
    preferredMode: { type: String, enum: ["phone", "whatsapp", "video", "in_person"], default: "phone" },
    scheduledAt: Date,
    adminNotes: { type: String, maxlength: 3000, default: "" }
  },
  { timestamps: true }
);

/* ---------- Payment ---------- */
const paymentSchema = new Schema(
  {
    booking: { type: Schema.Types.ObjectId, ref: "Booking", required: true, index: true },
    user: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    orderId: { type: String, required: true, unique: true },
    paymentId: { type: String, default: "" },
    signature: { type: String, default: "" },
    amount: { type: Number, required: true }, // paise
    currency: { type: String, default: "INR" },
    status: { type: String, enum: ["created", "paid", "failed"], default: "created", index: true },
    paidAt: Date
  },
  { timestamps: true }
);

/* ---------- Contact message ---------- */
const messageSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    email: { type: String, trim: true, maxlength: 120, default: "" },
    phone: { type: String, trim: true, maxlength: 20, default: "" },
    topic: { type: String, trim: true, maxlength: 80, default: "" },
    message: { type: String, trim: true, maxlength: 2000, default: "" },
    status: { type: String, enum: ["new", "read", "replied"], default: "new", index: true }
  },
  { timestamps: true }
);

/* ---------- Review ---------- */
const reviewSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: "User" },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    rating: { type: Number, min: 1, max: 5, required: true },
    text: { type: String, required: true, trim: true, maxlength: 1000 },
    approved: { type: Boolean, default: false, index: true }
  },
  { timestamps: true }
);

module.exports = {
  BOOKING_STATUSES,
  User: mongoose.model("User", userSchema),
  Service: mongoose.model("Service", serviceSchema),
  Booking: mongoose.model("Booking", bookingSchema),
  Payment: mongoose.model("Payment", paymentSchema),
  Message: mongoose.model("Message", messageSchema),
  Review: mongoose.model("Review", reviewSchema)
};
