(function () {
  'use strict';
  // WAMD is the last step of checkout — only a signed-in account can reach it.
  if (!(window.AppAuth && AppAuth.profile && AppAuth.profile())) {
    location.replace('order.html');
    return;
  }
  var shot = null, paid = false, leaving = false;
  var file = document.getElementById('wmShot'), btn = document.getElementById('wmPaid'),
      upload = document.getElementById('wmUpload'), status = document.getElementById('wmStatus');
  function draft() { try { return JSON.parse(localStorage.getItem(App.scopedKey('sc_order_draft')) || '{}'); } catch (e) { return {}; } }
  // Amount = selected items at LIVE catalogue prices + the SAME
  // distance-based fee shown on the order page. With an empty selection or
  // no known distance there is nothing safe to charge: the amount is 0 and
  // the customer goes back to the order page to finish checkout first —
  // never the old default top-tier 5 KD.
  function amount() {
    var d = draft();
    var items = App.Cart.list().filter(function (x) { return d.sel && d.sel[String(x.id)]; });
    var km = (d.distance == null || !isFinite(d.distance)) ? null : Number(d.distance);
    if (!items.length || km === null) return null;
    var sub = items.reduce(function (s, x) { return s + App.linePrice(x) * Number(x.qty || 1); }, 0);
    var fee = App.deliveryFee(km);
    if (fee === null || !(sub > 0)) return null;
    return sub + fee;
  }
  function fill(c) {
    var amt = amount();
    if (amt === null) {
      document.getElementById('wmAmount').textContent = App.fmtKD(0);
      document.getElementById('wmMessage').textContent =
        'Your order is not ready for payment yet — please finish checkout first.';
      if (btn) btn.disabled = true;
      if (!leaving) { leaving = true; location.replace('order.html'); }
      return;
    }
    document.getElementById('wmAmount').textContent = App.fmtKD(amt);
    document.getElementById('wmName').textContent = c.wamdName || c.shopName || 'Shop account';
    document.getElementById('wmNumber').textContent = c.wamdNumber || c.ownerPhone || '—';
    document.getElementById('wmMessage').textContent =
      'WAMD payment for your order to ' + (c.shopName || 'the shop') + '. Please pay ' + App.fmtKD(amt) + '.';
  }
  file.addEventListener('change', function () { var f = file.files[0]; if (!f) return; if (f.size > 10 * 1024 * 1024) { App.toast('Screenshot is too large', 'err'); return; } if (!App.DB) { App.toast('Please wait for connection', 'err'); return; } btn.disabled = true; status.textContent = 'Uploading screenshot…'; App.cloudUpload(f, function () {}).then(function (m) { shot = m; btn.disabled = false; btn.textContent = '✅ Continue to order'; status.textContent = 'Screenshot attached ✓'; }).catch(function (e) { btn.disabled = false; App.toast(e.message, 'err'); }); });
  btn.addEventListener('click', function () { if (amount() === null) { location.replace('order.html'); return; } if (!paid) { paid = true; upload.hidden = false; btn.textContent = '✅ Attach screenshot and continue'; status.textContent = 'Attach your payment screenshot, then continue.'; upload.scrollIntoView({ behavior: 'smooth', block: 'center' }); return; } if (!shot) { App.toast('Attach your payment screenshot first', 'err'); return; } localStorage.setItem('sc_wamd_shot', JSON.stringify(shot)); location.href = 'order.html?payment=wamd&paid=1'; });
  fill(App.cfg());
  App.on('config', function (c) { if (c) fill(c); });
  // Live prices / basket can land after first paint — re-price, and re-check
  // the empty-cart guard, whenever they change.
  App.on('products', function () { fill(App.cfg()); });
  App.on('cart', function () { fill(App.cfg()); });
})();
