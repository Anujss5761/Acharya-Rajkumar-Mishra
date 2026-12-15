(function () {
  var form = document.getElementById("bookForm");
  if (!form) return;
  var MAX = 10 * 1024 * 1024;

  // Show a small preview and size for each chosen file
  form.querySelectorAll(".upload input[type=file]").forEach(function (input) {
    var out = input.parentNode.querySelector(".preview");
    input.addEventListener("change", function () {
      out.textContent = "";
      var f = input.files && input.files[0];
      if (!f) return;
      var mb = (f.size / 1048576).toFixed(1) + " MB";
      if (f.size > MAX) {
        out.textContent = "Too large (" + mb + "). Please choose a file under 10 MB.";
        out.style.color = "#b91c1c";
        input.value = "";
        return;
      }
      out.style.color = "";
      if (/^image\//.test(f.type)) {
        var img = document.createElement("img");
        img.alt = "";
        img.src = URL.createObjectURL(f);
        out.appendChild(img);
      }
      out.appendChild(document.createTextNode(f.name + " · " + mb));
    });
  });

  // At least one consultation type
  var boxes = form.querySelectorAll('input[name="consultTypes"]');
  function syncTypes() {
    var any = Array.prototype.some.call(boxes, function (b) { return b.checked; });
    boxes[0].setCustomValidity(any ? "" : "Please select at least one consultation type.");
  }
  boxes.forEach(function (b) { b.addEventListener("change", syncTypes); });
  syncTypes();

  // Live fee: sum of the ticked types' prices (the server works it out again on submit)
  var amount = document.getElementById("feeAmount");
  var btn = document.getElementById("bookSubmit");
  var note = document.getElementById("feeNote");
  function rupees(n) { return "₹" + n.toLocaleString("en-IN"); }
  function updateFee() {
    var total = 0, count = 0, free = 0;
    boxes.forEach(function (b) {
      if (!b.checked) return;
      count++;
      var p = parseInt(b.getAttribute("data-price"), 10) || 0;
      if (p > 0) total += p; else free++;
    });
    amount.textContent = count === 0 ? "₹0" : total > 0 ? rupees(total) + (free ? " + on request" : "") : "On request";
    btn.textContent = total > 0 ? "Submit & continue to payment · " + rupees(total) : "Submit consultation form";
    if (note) note.hidden = total > 0;
  }
  boxes.forEach(function (b) { b.addEventListener("change", updateFee); });
  updateFee();

  form.addEventListener("submit", function (e) {
    syncTypes();
    if (!form.checkValidity()) {
      e.preventDefault();
      form.reportValidity();
      return;
    }
    btn.disabled = true;
    btn.textContent = "Uploading… please wait";
  });
})();
