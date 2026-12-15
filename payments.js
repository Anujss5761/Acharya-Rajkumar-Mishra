/*
 * Razorpay Checkout for acharyarajkumarmishra.com
 *
 * Prices live in the Google Apps Script backend (razorpay-backend/Code.gs),
 * never in this file, so visitors cannot change what they pay.
 *
 * Until BACKEND_URL is filled in, nothing changes on the site: every
 * "Book Now" button keeps opening its existing rzp.io payment link and the
 * Pricing section stays hidden.
 */
(function () {
    "use strict";

    var CONFIG = {
        // Public Razorpay Key ID (safe to show). NEVER put the Key Secret here.
        keyId: "rzp_live_U9viMkLgCd1GUt",
        // Paste the Apps Script Web App URL here after deploying it (ends with /exec).
        backendUrl: "",
        businessName: "Acharya Rajkumar Mishra",
        logo: "images/WhatsApp Image 2026-03-04 at 14.30.59.jpeg",
        themeColor: "#b8860b"
    };
    if (window.ARM_PAY_CONFIG) {
        for (var k in window.ARM_PAY_CONFIG) CONFIG[k] = window.ARM_PAY_CONFIG[k];
    }

    // Appointment form "Consultation Type" -> service name used in the backend price list.
    var FORM_TO_SERVICE = {
        "Marriage": "Marriage",
        "Career": "Own Career",
        "Health": "Health Tips",
        "Business": "Business",
        "Kundli Matching": "Kundli Matching"
    };

    var prices = null;          // { "Marriage": 1100, ... } in rupees, from the backend
    var fallbackLinks = {};     // service name -> existing rzp.io link

    function ready() {
        return !!(CONFIG.backendUrl && prices && typeof window.Razorpay === "function");
    }

    function callBackend(payload) {
        // text/plain avoids a CORS preflight, which Apps Script cannot answer.
        return fetch(CONFIG.backendUrl, {
            method: "POST",
            headers: { "Content-Type": "text/plain;charset=utf-8" },
            body: JSON.stringify(payload)
        }).then(function (r) { return r.json(); });
    }

    function rupees(n) {
        return "₹" + Number(n).toLocaleString("en-IN");
    }

    /* ---------- result popup ---------- */
    function notice(title, text, ok) {
        var old = document.getElementById("armPayNotice");
        if (old) old.remove();
        var box = document.createElement("div");
        box.id = "armPayNotice";
        box.className = "armpay-notice " + (ok ? "ok" : "warn");
        box.innerHTML = '<div class="armpay-notice-card"><h3></h3><p></p>' +
            '<button type="button" class="armpay-notice-btn">OK</button></div>';
        box.querySelector("h3").textContent = title;
        box.querySelector("p").textContent = text;
        box.querySelector("button").onclick = function () { box.remove(); };
        document.body.appendChild(box);
    }

    /*
     * Open the Razorpay popup for a service.
     * Resolves to "paid", "dismissed", "failed" or "skipped" (no online price / not set up).
     */
    function pay(service, customer) {
        customer = customer || {};
        if (!ready() || !prices[service]) return Promise.resolve("skipped");

        return callBackend({
            action: "createOrder",
            service: service,
            name: customer.name || "",
            email: customer.email || "",
            phone: customer.phone || ""
        }).then(function (order) {
            if (!order || !order.ok) throw new Error((order && order.error) || "Order failed");

            return new Promise(function (resolve) {
                var done = false;
                var rzp = new window.Razorpay({
                    key: order.key_id || CONFIG.keyId,
                    order_id: order.order_id,
                    amount: order.amount,
                    currency: order.currency || "INR",
                    name: CONFIG.businessName,
                    description: service,
                    image: CONFIG.logo,
                    prefill: {
                        name: customer.name || "",
                        email: customer.email || "",
                        contact: customer.phone || ""
                    },
                    notes: { service: service },
                    theme: { color: CONFIG.themeColor },
                    handler: function (res) {
                        done = true;
                        callBackend({
                            action: "verify",
                            razorpay_order_id: res.razorpay_order_id,
                            razorpay_payment_id: res.razorpay_payment_id,
                            razorpay_signature: res.razorpay_signature
                        }).then(function (v) {
                            if (v && v.ok) {
                                notice("Payment successful 🙏",
                                    service + " – " + rupees(order.amount / 100) +
                                    ". Payment ID: " + res.razorpay_payment_id +
                                    ". Acharya ji's team will contact you shortly.", true);
                                resolve("paid");
                            } else {
                                notice("Payment received, verification pending",
                                    "Please share this Payment ID on WhatsApp: " + res.razorpay_payment_id, false);
                                resolve("failed");
                            }
                        }).catch(function () {
                            notice("Payment received, verification pending",
                                "Please share this Payment ID on WhatsApp: " + res.razorpay_payment_id, false);
                            resolve("failed");
                        });
                    },
                    modal: {
                        ondismiss: function () { if (!done) resolve("dismissed"); }
                    }
                });
                rzp.on("payment.failed", function (r) {
                    done = true;
                    notice("Payment failed",
                        (r && r.error && r.error.description) || "Please try again.", false);
                    resolve("failed");
                });
                rzp.open();
            });
        }).catch(function () {
            // Backend unreachable: fall back to the old payment link if there is one.
            if (fallbackLinks[service]) {
                window.location.href = fallbackLinks[service];
                return "dismissed";
            }
            notice("Payment unavailable", "Please try again in a moment or contact us on WhatsApp.", false);
            return "failed";
        });
    }

    /* ---------- service cards ---------- */
    function hookServiceCards() {
        document.querySelectorAll(".premium-service-card").forEach(function (card) {
            var h = card.querySelector("h3");
            var a = card.querySelector('a[href*="rzp.io"]');
            if (!h || !a) return;
            var service = h.textContent.trim();
            fallbackLinks[service] = a.href;
            a.addEventListener("click", function (e) {
                if (!ready() || !prices[service]) return; // keep the old link
                e.preventDefault();
                pay(service);
            });
        });
    }

    /* ---------- pricing section ---------- */
    function renderPricing() {
        var section = document.getElementById("pricing");
        var grid = document.getElementById("pricingGrid");
        if (!section || !grid || !prices) return;
        var names = Object.keys(prices).filter(function (n) { return prices[n] > 0; });
        if (!names.length) return;

        grid.innerHTML = "";
        names.forEach(function (name) {
            var card = document.createElement("div");
            card.className = "pricing-card";
            card.innerHTML = '<h3></h3><div class="pricing-amount"></div>' +
                '<button type="button" class="pricing-btn">Pay Now</button>';
            card.querySelector("h3").textContent = name;
            card.querySelector(".pricing-amount").textContent = rupees(prices[name]);
            card.querySelector("button").addEventListener("click", function () { pay(name); });
            grid.appendChild(card);
        });
        section.hidden = false;
        var navLink = document.getElementById("navPricing");
        if (navLink) navLink.hidden = false;
    }

    function loadPrices() {
        if (!CONFIG.backendUrl) return Promise.resolve();
        return fetch(CONFIG.backendUrl + (CONFIG.backendUrl.indexOf("?") > -1 ? "&" : "?") + "action=prices")
            .then(function (r) { return r.json(); })
            .then(function (d) {
                if (d && d.ok && d.prices) {
                    prices = d.prices;
                    renderPricing();
                }
            })
            .catch(function () { /* stay on fallback links */ });
    }

    window.ARMPay = {
        pay: pay,
        ready: ready,
        // Called by the appointment form after the booking is saved.
        payForBooking: function (consultation, customer) {
            var service = FORM_TO_SERVICE[consultation] || consultation;
            return pay(service, customer);
        }
    };

    function init() {
        hookServiceCards();
        loadPrices();
    }
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
    else init();
})();
