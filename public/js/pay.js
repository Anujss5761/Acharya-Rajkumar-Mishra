(function () {
  var btn = document.getElementById("payBtn");
  if (!btn) return;
  var errBox = document.getElementById("payError");
  var csrf = document.querySelector('meta[name="csrf-token"]').content;
  var label = btn.textContent;

  function post(url, body) {
    return fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf, Accept: "application/json" },
      credentials: "same-origin",
      body: JSON.stringify(body)
    }).then(function (r) {
      return r.json().catch(function () { return { ok: false, error: "Unexpected response" }; });
    });
  }

  function showError(msg) {
    errBox.textContent = msg;
    errBox.hidden = false;
    btn.disabled = false;
    btn.textContent = label;
  }

  function pay() {
    errBox.hidden = true;
    if (typeof window.Razorpay !== "function") return showError("Payment window couldn't load. Check your connection and try again.");
    btn.disabled = true;
    btn.textContent = "Opening secure payment…";

    post("/api/payments/order", { bookingId: btn.dataset.booking }).then(function (o) {
      if (!o.ok) return showError(o.error || "Could not start payment.");
      var rzp = new window.Razorpay({
        key: o.key,
        order_id: o.orderId,
        amount: o.amount,
        currency: o.currency,
        name: "Acharya Rajkumar Mishra",
        description: o.description,
        image: "/images/logo.jpeg",
        prefill: o.prefill,
        theme: { color: "#e3792b" },
        handler: function (res) {
          btn.textContent = "Confirming payment…";
          post("/api/payments/verify", res).then(function (v) {
            if (v.ok) window.location.href = v.redirect;
            else showError(v.error || "Payment could not be verified.");
          }).catch(function () {
            showError("Payment done but we couldn't confirm it. Please refresh this page – or share payment ID " + res.razorpay_payment_id + " on WhatsApp.");
          });
        },
        modal: { ondismiss: function () { btn.disabled = false; btn.textContent = label; } }
      });
      rzp.on("payment.failed", function (r) {
        post("/api/payments/failed", { orderId: o.orderId });
        showError((r.error && r.error.description) || "Payment failed. Please try again.");
      });
      rzp.open();
    }).catch(function () { showError("Network problem. Please try again."); });
  }

  btn.addEventListener("click", pay);
  if (btn.dataset.autopay === "1") pay();
})();
