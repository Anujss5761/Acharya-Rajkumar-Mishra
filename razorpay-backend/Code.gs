/**
 * Razorpay backend for acharyarajkumarmishra.com  (Google Apps Script)
 *
 * What it does
 *   GET  ?action=prices   -> the price list shown on the website
 *   POST createOrder      -> creates a Razorpay order at the price set below
 *   POST verify           -> checks Razorpay's signature so fake "payments" are rejected
 *   Every order and payment is written to the "Payments" sheet.
 *
 * Your Key Secret is NOT in this file. Put it in
 *   Project Settings -> Script Properties:
 *     RAZORPAY_KEY_ID      = rzp_live_U9viMkLgCd1GUt
 *     RAZORPAY_KEY_SECRET  = (your secret from Razorpay Dashboard -> Account & Settings -> API Keys)
 */

// ===== PRICES IN RUPEES =====
// Set the fee for each service. 0 = not sold online (the site keeps its old link / no payment step).
// Names must match the service card titles on the website.
var PRICES = {
  "Name Analysis": 0,
  "Health Tips": 0,
  "Own Career": 0,
  "Numerology": 0,
  "Workshop Lesson": 0,
  "Festival": 0,
  "Gem Stone": 0,
  "Pregnancy": 0,
  "Kundli Dosh": 0,
  "Marriage": 0,
  // Appointment-form types without a service card:
  "Business": 0,
  "Kundli Matching": 0
};

var SHEET_NAME = "Payments";

function doGet(e) {
  var action = e && e.parameter && e.parameter.action;
  if (action === "prices") {
    var list = {};
    Object.keys(PRICES).forEach(function (k) {
      if (PRICES[k] > 0) list[k] = PRICES[k];
    });
    return json_({ ok: true, currency: "INR", prices: list });
  }
  return json_({ ok: true, message: "Razorpay backend is running" });
}

function doPost(e) {
  try {
    var data = JSON.parse(e.postData.contents);
    if (data.action === "createOrder") return json_(createOrder_(data));
    if (data.action === "verify") return json_(verify_(data));
    return json_({ ok: false, error: "Unknown action" });
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  }
}

function createOrder_(data) {
  var service = String(data.service || "");
  var price = PRICES[service];
  if (!price || price <= 0) return { ok: false, error: "This service is not available for online payment" };

  var keys = keys_();
  var res = UrlFetchApp.fetch("https://api.razorpay.com/v1/orders", {
    method: "post",
    contentType: "application/json",
    headers: { Authorization: "Basic " + Utilities.base64Encode(keys.id + ":" + keys.secret) },
    payload: JSON.stringify({
      amount: Math.round(price * 100), // paise
      currency: "INR",
      receipt: "arm_" + new Date().getTime(),
      notes: {
        service: service,
        name: clip_(data.name),
        email: clip_(data.email),
        phone: clip_(data.phone)
      }
    }),
    muteHttpExceptions: true
  });

  var order = JSON.parse(res.getContentText());
  if (res.getResponseCode() !== 200 || !order.id) {
    return { ok: false, error: (order.error && order.error.description) || "Could not create order" };
  }

  sheet_().appendRow([
    new Date(), order.id, "", service, price,
    clip_(data.name), clip_(data.email), clip_(data.phone), "created"
  ]);

  return { ok: true, order_id: order.id, amount: order.amount, currency: order.currency, key_id: keys.id };
}

function verify_(data) {
  var orderId = String(data.razorpay_order_id || "");
  var paymentId = String(data.razorpay_payment_id || "");
  var signature = String(data.razorpay_signature || "");
  if (!orderId || !paymentId || !signature) return { ok: false, error: "Missing fields" };

  var bytes = Utilities.computeHmacSha256Signature(orderId + "|" + paymentId, keys_().secret);
  var expected = bytes.map(function (b) { return ("0" + (b & 0xff).toString(16)).slice(-2); }).join("");
  var ok = expected === signature;

  var sh = sheet_();
  var cell = sh.createTextFinder(orderId).matchEntireCell(true).findNext();
  if (cell) {
    sh.getRange(cell.getRow(), 3).setValue(paymentId);
    sh.getRange(cell.getRow(), 9).setValue(ok ? "PAID" : "signature mismatch");
  } else {
    sh.appendRow([new Date(), orderId, paymentId, "", "", "", "", "", ok ? "PAID" : "signature mismatch"]);
  }
  return { ok: ok };
}

/* ---------- helpers ---------- */

function keys_() {
  var p = PropertiesService.getScriptProperties();
  var id = p.getProperty("RAZORPAY_KEY_ID");
  var secret = p.getProperty("RAZORPAY_KEY_SECRET");
  if (!id || !secret) throw new Error("Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in Script Properties");
  return { id: id, secret: secret };
}

function sheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(SHEET_NAME);
  if (!sh) {
    sh = ss.insertSheet(SHEET_NAME);
    sh.appendRow(["Time", "Order ID", "Payment ID", "Service", "Amount (₹)", "Name", "Email", "Phone", "Status"]);
    sh.setFrozenRows(1);
  }
  return sh;
}

function clip_(v) {
  return String(v || "").slice(0, 200);
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
