(function () {
  'use strict';

  var S = {
    step: 1,
    sel: {},
    selInit: false,
    customer: { name: '', phone: '', address: '', lat: null, lng: null },
    distance: null,
    payment: 'cod',
    transferId: '',
    ss: null,
    feeEstimated: false,
    geoApprox: false,
    locAddress: '',
    submitting: false,
    done: false,
    buyerLoaded: false
  };

  var maps = { loaded: false, ok: false, map: null, marker: null };

  function el(id) { return document.getElementById(id); }

  // Unknown distance -> fee 0 on screen and submit is blocked, never the
  // maximum 5 KD tier by default.
  function feeNow() { var f = App.deliveryFee(S.distance); return f === null ? 0 : f; }
  function feeKnown() { return App.deliveryFee(S.distance) !== null; }

  // ---- Login gate ---------------------------------------------------------
  // An order can only be placed by a signed-in account: it is what ties the
  // basket, the order and the delivery tracker together.
  function signedIn() {
    return !!(window.AppAuth && AppAuth.profile && AppAuth.profile());
  }

  function renderGateSummary() { try { if (signedIn() || n > 1) saveDraft(); } catch (e) {}
    var box = el('gateSummary'); if (!box) return;
    try {
      var items = App.Cart.list();
      if (!items.length) { box.hidden = true; return; }
      var sub = 0, n = 0;
      items.forEach(function (x) { sub += App.linePrice(x) * (x.qty || 1); n += (x.qty || 1); });
      el('gateCount').textContent = 'Basket (' + n + ' item' + (n > 1 ? 's' : '') + ')';
      el('gateSubtotal').textContent = App.fmtKD(sub);
      el('gateTotal').textContent = App.fmtKD(sub);
      box.hidden = false;
    } catch (e) { box.hidden = true; }
  }
  function applyGate() {
    var gate = el('loginGate'), flow = el('orderFlow'), done = el('doneView');
    if (!gate) return;
    var yes = signedIn();
    gate.hidden = yes;
    if (!yes) renderGateSummary();
    gate.style.display = yes ? 'none' : 'block';
    if (flow) flow.style.display = yes ? '' : 'none';
    if (done) done.style.display = (yes && S.done) ? 'block' : 'none';
  }

  function fillFromProfile() {
    var p = (window.AppAuth && AppAuth.profile && AppAuth.profile()) || null;
    if (!p) return;
    if (el('fName') && !el('fName').value.trim() && p.name) el('fName').value = p.name;
    if (el('fPhone') && !el('fPhone').value.trim() && p.phone) el('fPhone').value = p.phone;
    if (!S.customer.name && p.name) S.customer.name = p.name;
    if (!S.customer.phone && p.phone) S.customer.phone = p.phone;
    saveBuyer();
  }

  function selectedItems() {
    return App.Cart.list().filter(function (x) { return S.sel[String(x.id)]; });
  }

  // The basket is re-keyed when the signed-in copy is merged, when an old id-less
  // line is repaired, or when another tab writes to it. Selection is therefore
  // re-based on the LIVE basket on every render: unknown keys are dropped and
  // newly appeared lines are selected. Without this a stale draft shows
  // "1 of 1 selected" while the real selection is empty and Continue refuses
  // to move on.
  function syncSel(items) {
    var next = {};
    items.forEach(function (x) {
      var k = String(x.id);
      var prev = S.sel[k];
      var ok = stockOf(x).ok;
      // A line that cannot be ordered right now is always unticked, so the
      // tick, the "n of m selected" counter and the subtotal never disagree.
      next[k] = ok ? (prev === undefined ? true : prev) : false;
    });
    S.sel = next;
    S.selInit = true;
  }

  // Stock lives on the product, not in the basket, so it is read live here.
  // out  — the shop flipped the product to "out of stock"
  // max  — a stock quantity is published (null = unlimited)
  function stockOf(item) {
    var qty = Math.max(1, Number(item.qty || 1));
    var p = App.getProduct ? App.getProduct(item.id) : null;
    if (!p) return { ok: !App.loaded.products, out: !!App.loaded.products, max: null, qty: qty, name: item.name };
    var out = p.inStock === false;
    var max = null;
    if (p.stockQty !== undefined && p.stockQty !== null && p.stockQty !== '') {
      var n = Number(p.stockQty);
      if (isFinite(n) && n >= 0) {
        max = Math.floor(n);
        if (max <= 0) out = true;
      }
    }
    var over = max !== null && qty > max;
    return {
      ok: !out && !over,
      out: out,
      over: over,
      max: max,
      qty: qty,
      name: p.name || item.name
    };
  }

  function stockProblems(sel) {
    return sel.filter(function (x) { return !stockOf(x).ok; }).map(function (x) {
      var s = stockOf(x);
      return s.out ? (s.name + ' is out of stock')
        : (s.name + ' — only ' + s.max + ' left, please reduce the quantity');
    });
  }

  function subtotal() {
    return selectedItems().reduce(function (s, x) { return s + App.linePrice(x) * (x.qty || 1); }, 0);
  }

  function saveDraft() {
    try { localStorage.setItem(App.scopedKey('sc_order_draft'), JSON.stringify({ sel: S.sel, customer: S.customer, distance: S.distance, step: S.step, payment: S.payment, transferId: S.transferId, feeEstimated: S.feeEstimated, geoApprox: S.geoApprox, locAddress: S.locAddress })); } catch (e) {}
  }

  function restoreDraft() {
    try {
      var d = JSON.parse(localStorage.getItem(App.scopedKey('sc_order_draft')) || 'null');
      if (!d) return;
      S.sel = d.sel || {};
      S.selInit = true;
      S.customer = d.customer || S.customer;
      S.distance = d.distance == null ? null : d.distance;
      S.feeEstimated = !!d.feeEstimated;
      S.geoApprox = !!d.geoApprox;
      S.locAddress = d.locAddress || '';
      // A saved pin/estimate only belongs to the address it was taken for.
      if (S.locAddress && S.customer.address && S.locAddress !== S.customer.address) {
        S.customer.lat = null; S.customer.lng = null;
        S.distance = null; S.feeEstimated = false; S.geoApprox = false; S.locAddress = '';
      }
      if (d.payment === 'wamd' || d.payment === 'cod') S.payment = d.payment;
      if (d.transferId) { S.transferId = d.transferId; if (el('fTransferId')) el('fTransferId').value = d.transferId; }
      S.restoreStep = Math.min(5, Math.max(1, Number(d.step) || 1));
      if (el('fName')) el('fName').value = S.customer.name || '';
      if (el('fPhone')) el('fPhone').value = S.customer.phone || '';
      var parts = String(S.customer.address || '').split(', ');
      if (el('fArea')) el('fArea').value = parts.shift() || '';
      parts.forEach(function (p) {
        if (/^Block /.test(p) && el('fBlock')) el('fBlock').value = p.replace(/^Block /, '');
        else if (/^Street /.test(p) && el('fStreet')) el('fStreet').value = p.replace(/^Street /, '');
        else if (/^Notes: /.test(p) && el('fNotes')) el('fNotes').value = p.replace(/^Notes: /, '');
        else if (el('fBuilding') && !el('fBuilding').value) el('fBuilding').value = p;
      });
      var shot = localStorage.getItem('sc_wamd_shot');
      if (shot) { S.ss = JSON.parse(shot); localStorage.removeItem('sc_wamd_shot'); }
    } catch (e) {}
  }

  function goStep(n) {
    S.step = n;
    try { saveDraft(); } catch (e) {}
    Array.prototype.forEach.call(document.querySelectorAll('.ostep'), function (e) {
      e.classList.toggle('on', Number(e.getAttribute('data-step')) === n);
    });
    Array.prototype.forEach.call(document.querySelectorAll('.stp'), function (e) {
      var i = Number(e.getAttribute('data-step'));
      e.classList.toggle('on', i === n);
      e.classList.toggle('done', i < n);
    });
    Array.prototype.forEach.call(document.querySelectorAll('.stp-line'), function (e) {
      e.classList.toggle('on', Number(e.getAttribute('data-line')) < n);
    });
    if (n === 1) renderCart();
    if (n === 2) { renderDetails(); }
    if (n === 3 || n === 4 || n === 5) renderPayment();
    // Move keyboard/screen-reader focus to the new step heading so assistive
    // technology announces the change instead of staying on the old button.
    var head = document.querySelector('.ostep[data-step="' + n + '"] h3, .ostep[data-step="' + n + '"] h2');
    if (head) {
      try { head.setAttribute('tabindex', '-1'); head.focus({ preventScroll: true }); } catch (e) {}
    }
    try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (e) { window.scrollTo(0, 0); }
  }

  function renderCart() {
    var list = el('cartList');
    var emptyBox = el('cartEmpty');
    var panel = el('cartPanel');
    if (!list) return;

    var items = App.Cart.list();

    syncSel(items);

    if (!items.length) {
      if (panel) panel.style.display = 'none';
      if (emptyBox) emptyBox.style.display = 'block';
      return;
    }
    if (panel) panel.style.display = 'block';
    if (emptyBox) emptyBox.style.display = 'none';

    list.innerHTML = items.map(function (x) {
      var on = !!S.sel[String(x.id)];
      var st = stockOf(x);
      if (!st.ok) on = false;
      var maxed = st.max !== null && (x.qty || 1) >= st.max;
      return '<div class="cart-row' + (on ? '' : ' off') + (st.ok ? '' : ' bad') + '" data-id="' + App.esc(x.id) + '">' +
        '<button type="button" class="ck' + (on ? ' on' : '') + '" data-act="tick"' + (st.ok ? '' : ' disabled') + ' aria-label="select"><svg viewBox="0 0 24 24"><path d="M4 12.5l5.5 5.5L20 6.5"/></svg></button>' +
        '<div class="cart-img">' + (x.image ? '<img src="' + App.esc(x.image) + '" alt="" loading="lazy">' : '<div style="display:flex;height:100%;align-items:center;justify-content:center">🛍️</div>') + '</div>' +
        '<div class="cart-nm"><b>' + App.esc(x.name) + '</b><span>' + App.fmtKD(App.linePrice(x)) + ' each</span>' +
          (st.ok ? '' : '<span class="cart-oos">' + (st.out ? 'Out of stock' : 'Only ' + st.max + ' left — reduce quantity') + '</span>') +
          '<div class="qty" role="group" aria-label="Quantity for ' + App.esc(x.name) + '">' +
            '<button type="button" class="q-b" data-act="minus" aria-label="Decrease quantity of ' + App.esc(x.name) + '">−</button>' +
            '<span class="q-n" aria-live="polite">' + (x.qty || 1) + '</span>' +
            '<button type="button" class="q-b" data-act="plus"' + (maxed ? ' disabled' : '') + ' aria-label="Increase quantity of ' + App.esc(x.name) + '">+</button>' +
          '</div>' +
        '</div>' +
        '<div class="cart-rt"><b>' + App.fmtKD(App.linePrice(x) * (x.qty || 1)) + '</b>' +
          '<button type="button" class="cart-del" data-act="del">Remove</button></div>' +
      '</div>';
    }).join('');

    var sel = selectedItems();
    el('cSelCount').textContent = sel.length + ' of ' + items.length + ' selected';
    el('cSubtotal').textContent = App.fmtKD(subtotal());
    el('s1Next').disabled = sel.length === 0;

    var warn = el('cStockWarn');
    var bad = stockProblems(App.Cart.list());
    if (warn) {
      warn.hidden = bad.length === 0;
      warn.textContent = bad.length ? bad.join(' • ') : '';
    }

    Array.prototype.forEach.call(list.querySelectorAll('[data-act]'), function (button) {
      button.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        handleCartAction(button);
      });
    });
  }

  function handleCartAction(btn) {
    var row = btn;
    while (row && !(row.classList && row.classList.contains('cart-row'))) row = row.parentNode;
    if (!row) return;
    var id = row.getAttribute('data-id');
    var act = btn.getAttribute('data-act');
    var items = App.Cart.list();
    var item = null;
    items.forEach(function (x) { if (!item && String(x.id) === String(id)) item = x; });

    // Older carts were saved without an id (a previous bug) — fall back to the
    // visible product name so the +/- controls still work.
    if (!item) {
      var nameEl = row.querySelector('.cart-nm b');
      var nm = nameEl ? nameEl.textContent : '';
      items.forEach(function (x) { if (!item && x.name === nm) item = x; });
      if (item) id = item.id;
    }
    if (!item) return;

    if (act === 'tick') S.sel[String(id)] = !S.sel[String(id)];
    if (act === 'plus') {
      var st = stockOf(item);
      var want = Number(item.qty || 1) + 1;
      if (st.max !== null && want > st.max) {
        App.toast('Only ' + st.max + ' of these in stock', 'err');
        want = st.max;
      }
      App.Cart.setQty(id, want);
    }
    if (act === 'minus') App.Cart.setQty(id, Number(item.qty || 1) - 1);
    if (act === 'del') {
      App.Cart.remove(id);
      delete S.sel[String(id)];
      App.toast('Removed from basket');
    }
    renderCart();
  }

  function loadBuyer() {
    if (S.buyerLoaded) return;
    S.buyerLoaded = true;
    try {
      var b = JSON.parse(localStorage.getItem(App.scopedKey('sc_buyer')) || '{}');
      if (b.name) { S.customer.name = b.name; el('fName').value = b.name; }
      if (b.phone) { S.customer.phone = b.phone; el('fPhone').value = b.phone; }
    } catch (e) {}
  }

  function saveBuyer() {
    try {
      localStorage.setItem(App.scopedKey('sc_buyer'), JSON.stringify({ name: S.customer.name, phone: S.customer.phone }));
    } catch (e) {}
  }

  function renderDetails() {
    loadBuyer();
    fillFromProfile();
    updateLocInfo();
  }

  function addressFromForm() {
    return [
      el('fArea') && el('fArea').value.trim(),
      el('fBlock') && el('fBlock').value.trim() ? 'Block ' + el('fBlock').value.trim() : '',
      el('fStreet') && el('fStreet').value.trim() ? 'Street ' + el('fStreet').value.trim() : '',
      el('fBuilding') && el('fBuilding').value.trim(),
      el('fNotes') && el('fNotes').value.trim() ? 'Notes: ' + el('fNotes').value.trim() : ''
    ].filter(Boolean).join(', ');
  }

  // Approximate centres of common Kuwait areas, used ONLY to estimate the
  // delivery fee when GPS is unavailable — instead of charging the maximum
  // 5 KD tier for an unknown distance.
  var AREA_POINTS = [
    ['jleeb al shuyoukh|jleeb|jaleeb|جليب', 29.2844, 47.9656, 'Jleeb Al-Shuyoukh'],
    ['farwaniya|الفروانية', 29.277, 47.958, 'Farwaniya'],
    ['khaitan|خيطان', 29.302, 47.969, 'Khaitan'],
    ['al riggae|riggae|الرقعي', 29.290, 47.937, 'Al-Riggae'],
    ['ardiya|العارضية', 29.272, 47.917, 'Ardiya'],
    ['andalus|الأندلس', 29.292, 47.901, 'Andalus'],
    ['firdous|الفردوس', 29.303, 47.892, 'Firdous'],
    ['omariya|العمرية', 29.293, 47.947, 'Omariya'],
    ['rabiya|الرابية', 29.290, 47.955, 'Rabiya'],
    ['sabah al nasser|صباح الناصر', 29.270, 47.895, 'Sabah Al-Nasser'],
    ['abdullah al mubarak', 29.240, 47.890, 'Abdullah Al-Mubarak'],
    ['dajeej|الضجيج', 29.255, 47.965, 'Dajeej'],
    ['shuwaikh|الشويخ', 29.320, 47.940, 'Shuwaikh'],
    ['kuwait city|sharq|mirqab|الشرق|المرقاب|مدينة الكويت', 29.376, 47.978, 'Kuwait City'],
    ['shamiya|الشامية', 29.355, 47.955, 'Shamiya'],
    ['kaifan|كيفان', 29.335, 47.955, 'Kaifan'],
    ['khaldiya|الخالدية', 29.325, 47.955, 'Khaldiya'],
    ['rawda|الروضة', 29.330, 47.985, 'Rawda'],
    ['nuzha|النزهة', 29.340, 47.975, 'Nuzha'],
    ['faiha|الفيحاء', 29.345, 47.985, 'Faiha'],
    ['adailiya|العديلية', 29.330, 48.005, 'Adailiya'],
    ['jabriya|الجابرية', 29.320, 48.020, 'Jabriya'],
    ['surra|السرة', 29.305, 48.000, 'Surra'],
    ['qortuba|قرطبة', 29.310, 47.985, 'Qortuba'],
    ['yarmouk|اليرموك', 29.315, 47.975, 'Yarmouk'],
    ['hawalli|حولي', 29.333, 48.028, 'Hawalli'],
    ['salmiya|السالمية', 29.340, 48.075, 'Salmiya'],
    ['shaab|الشعب', 29.355, 48.045, 'Shaab'],
    ['dasma|الدسمة', 29.375, 48.035, 'Dasma'],
    ['mishref|مشرف', 29.270, 48.055, 'Mishref'],
    ['bayan|بيان', 29.300, 48.045, 'Bayan'],
    ['sabah al salem|صباح السالم', 29.255, 48.060, 'Sabah Al-Salem'],
    ['qurain|القرين', 29.210, 48.075, 'Qurain'],
    ['mubarak al kabeer|مبارك الكبير', 29.225, 48.065, 'Mubarak Al-Kabeer'],
    ['abu futaira|أبو فطيرة', 29.235, 48.095, 'Abu Futaira'],
    ['messila|المسيلة', 29.260, 48.090, 'Messila'],
    ['fintas|الفنطاس', 29.175, 48.120, 'Fintas'],
    ['egaila|aqila|العقيلة', 29.180, 48.135, 'Egaila'],
    ['abu halifa|أبو حليفة', 29.155, 48.125, 'Abu Halifa'],
    ['mahboula|المهبولة', 29.165, 48.115, 'Mahboula'],
    ['mangaf|المنقف', 29.115, 48.130, 'Mangaf'],
    ['fahaheel|الفحيحيل', 29.085, 48.090, 'Fahaheel'],
    ['ahmadi|الأحمدي', 29.075, 48.065, 'Ahmadi'],
    ['sabahiya|الصباحية', 29.105, 48.095, 'Sabahiya'],
    ['dhaher|الظهر', 29.180, 48.070, 'Dhaher'],
    ['hadiya|هدية', 29.185, 48.075, 'Hadiya'],
    ['riqqa|الرقة', 29.175, 48.115, 'Riqqa'],
    ['jahra|الجهراء', 29.337, 47.658, 'Jahra'],
    ['saad al abdullah|سعد العبدالله', 29.305, 47.705, 'Saad Al-Abdullah'],
    ['gharnata|granada|غرناطة', 29.305, 47.845, 'Gharnata'],
    ['qairawan|القيروان', 29.315, 47.815, 'Qairawan'],
    ['sulaibikhat|الصليبيخات', 29.315, 47.835, 'Sulaibikhat'],
    ['sabah al ahmad|صباح الأحمد', 28.770, 48.130, 'Sabah Al-Ahmad'],
    ['wafra|الوفرة', 28.570, 48.030, 'Wafra'],
    ['khairan|الخيران', 28.650, 48.280, 'Khairan'],
    ['abdali|العبدلي', 30.050, 47.700, 'Abdali']
  ];
  function estimateFromArea(area) {
    var norm = String(area || '').toLowerCase().replace(/[^a-z0-9\u0600-\u06FF]+/g, ' ').trim();
    if (!norm) return null;
    var best = null;
    AREA_POINTS.forEach(function (row) {
      row[0].split('|').forEach(function (alias) {
        if (norm.indexOf(alias) !== -1 && (!best || alias.length > best.alias.length)) {
          best = { alias: alias, lat: row[1], lng: row[2], name: row[3] };
        }
      });
    });
    if (!best) return null;
    var c = App.cfg();
    best.km = Math.round(App.haversine(Number(c.shopLat), Number(c.shopLng), best.lat, best.lng) * 10) / 10;
    return best;
  }

  // Editing the address after a pin/estimate was taken invalidates that
  // location: the fee must be re-estimated for the new address.
  function invalidateLoc() {
    if (S.customer.lat == null && S.distance == null && !S.feeEstimated) return;
    S.customer.lat = null;
    S.customer.lng = null;
    S.distance = null;
    S.feeEstimated = false;
    S.geoApprox = false;
    S.locAddress = '';
    if (maps.map && maps.marker) {
      try { maps.map.removeLayer(maps.marker); } catch (e) {}
      maps.marker = null;
    }
    var box = el('locInfo');
    if (box) box.innerHTML = '<b>⚠️ Address changed</b> — the previous location was cleared. ' +
      'Tap “Use my current location”, or press Continue and we will estimate the delivery fee from the new area.';
    try { saveDraft(); } catch (e) {}
  }

  function updateLocInfo() {
    var box = el('locInfo');
    if (!box) return;
    if (S.customer.lat == null) {
      if (S.feeEstimated && S.distance != null) {
        box.innerHTML = '📍 <b>Delivery fee estimated from your area</b> (approx ' +
          S.distance.toFixed(1) + ' km): <b>' + App.fmtKD(feeNow()) + '</b>. ' +
          'The shop will confirm on WhatsApp if the exact fee differs.';
      } else {
        box.textContent = 'Tap the button — your area and address will fill automatically. ' +
          'No GPS? Type your area and we will estimate the delivery fee from it.';
      }
      return;
    }
    var d = S.distance != null ? S.distance.toFixed(1) + ' km' : '—';
    box.innerHTML = '✅ Location set — <b>' + App.esc(S.customer.address || 'address filled') + '</b><br>' +
      d + ' from the shop • Delivery: <b>' + App.fmtKD(feeNow()) + '</b>' +
      (S.feeEstimated ? ' (estimated)' : '');
  }

  function mapFallback(msg) {
    var box = el('mapBox');
    if (!box) return;
    if (box.querySelector('.map-fallback')) {
      box.querySelector('.map-fallback').innerHTML =
        '<div style="font-size:26px">🗺️</div><div>' + App.esc(msg) + '</div>' +
        '<div><b>Tip:</b> you can still use “Use my location” (GPS) for an accurate point.</div>';
      return;
    }
    var d = document.createElement('div');
    d.className = 'map-fallback';
    d.innerHTML = '<div style="font-size:26px">🗺️</div><div>' + App.esc(msg) + '</div>' +
      '<div><b>Tip:</b> you can still use “Use my location” (GPS) for an accurate point.</div>';
    box.appendChild(d);
  }

  function setLoc(lat, lng, address, doGeocode) {
    S.customer.lat = Number(lat);
    S.customer.lng = Number(lng);
    if (address) {
      S.customer.address = address;
      var ai = el('fAddr');
      if (ai) ai.value = address;
    }
    var c = App.cfg();
    S.distance = App.haversine(Number(c.shopLat), Number(c.shopLng), S.customer.lat, S.customer.lng);
    // Precise sources (map pin, drag, GPS, typed coordinates) clear the
    // "city-level" warning; approximate callers set it again after calling us.
    S.geoApprox = false;
    S.feeEstimated = false;
    S.locAddress = addressFromForm();
    if (doGeocode) S.geoName = '';

    if (maps.map && window.L) {
      if (maps.marker) {
        maps.marker.setLatLng([S.customer.lat, S.customer.lng]);
      } else {
        maps.marker = L.marker([S.customer.lat, S.customer.lng], {
          draggable: true,
          icon: L.divIcon({ className: 'sc-pin', html: '<i></i>', iconSize: [26, 34], iconAnchor: [13, 32] })
        }).addTo(maps.map);
        maps.marker.on('dragend', function () {
          var p = maps.marker.getLatLng();
          setLoc(p.lat, p.lng, null, true);
        });
      }
      try {
        var z = Math.max(maps.map.getZoom(), 12);
        maps.map.setView([S.customer.lat, S.customer.lng], z);
      } catch (e) {}
    }

    updateLocInfo();

    if (doGeocode) reverseGeo(S.customer.lat, S.customer.lng);
  }

  // Free reverse geocode (OSM Nominatim — no key, CORS open). Used only to
  // tell the customer which area the pin landed on; the typed address in the
  // form stays what we ship with.
  var geoBusy = false, geoLast = 0;
  function reverseGeo(lat, lng) {
    if (geoBusy || Date.now() - geoLast < 1200) return;
    geoBusy = true;
    geoLast = Date.now();
    var url = 'https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&accept-language=en&lat=' +
      encodeURIComponent(lat) + '&lon=' + encodeURIComponent(lng);
    fetch(url, { headers: { 'Accept': 'application/json' }, mode: 'cors' })
      .then(function (r) { return r && r.ok ? r.json() : null; })
      .then(function (j) {
        geoBusy = false;
        if (!j || !j.display_name) return;
        // Address was edited / location cleared while this was in flight.
        if (S.customer.lat == null || Math.abs(S.customer.lat - lat) > 0.0001 ||
            Math.abs(S.customer.lng - lng) > 0.0001) return;
        S.geoName = String(j.display_name);
        var a = j.address || {};
        var area = a.suburb || a.neighbourhood || a.city_district || a.town || a.city || a.village || '';
        var street = a.road || '';
        var building = [a.house_number, a.building].filter(Boolean).join(' ');
        if (area && el('fArea')) el('fArea').value = area;
        if (street && el('fStreet')) el('fStreet').value = street;
        if (building && el('fBuilding') && !el('fBuilding').value.trim()) el('fBuilding').value = building;
        S.customer.address = addressFromForm() || String(j.display_name).split(',').slice(0, 4).join(', ');
        S.locAddress = addressFromForm();
        updateLocInfo();
        App.toast('Address filled automatically ✓', 'ok');
      })
      .catch(function () { geoBusy = false; });
  }

  function ensureMapCss() {
    if (document.getElementById('leafletCss')) return;
    var l = document.createElement('link');
    l.id = 'leafletCss';
    l.rel = 'stylesheet';
    l.href = 'css/leaflet.css?v=10';
    document.head.appendChild(l);
  }

  function buildMap() {
    if (maps.map || !window.L) return;
    var box = el('mapBox');
    var c = App.cfg();
    var center = [Number(c.shopLat) || 29.2844, Number(c.shopLng) || 47.9656];
    if (!box) return;
    var fb = box.querySelector('.map-fallback');
    if (fb) fb.remove();
    try {
      maps.map = L.map(box, { scrollWheelZoom: false, attributionControl: true }).setView(center, 11);
      maps.ok = true;
      var tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; OpenStreetMap contributors'
      });
      var errs = 0;
      tiles.on('tileerror', function () {
        if (++errs >= 3 && maps.ok) {
          maps.ok = false;
          mapFallback('Map tiles are blocked on this network. GPS, coordinates and “Find my area” still work.');
        }
      });
      tiles.addTo(maps.map);
      L.circleMarker(center, {
        radius: 7, color: '#0f172a', weight: 2, fillColor: '#22c55e', fillOpacity: 1
      }).addTo(maps.map).bindPopup('<b>Fix and Fit store</b><br>Jleeb Al-Shuyoukh, Kuwait');
      maps.map.on('click', function (e) {
        setLoc(e.latlng.lat, e.latlng.lng, null, true);
      });
    } catch (e) {
      mapFallback('Map could not start: ' + (e && e.message ? e.message : 'error'));
      return;
    }
    if (S.customer.lat != null && S.customer.lng != null) {
      setLoc(S.customer.lat, S.customer.lng, null, false);
    }
    setTimeout(function () { try { maps.map.invalidateSize(); } catch (e) {} }, 150);
  }

  // Called when step 2 opens (the pane is display:none until then, so
  // Leaflet measures a 0×0 box unless we invalidateSize on re-entry).
  function initMap() {
    ensureMapCss();
    if (window.L) {
      if (maps.map) {
        if (S.customer.lat != null && S.customer.lng != null) {
          setLoc(S.customer.lat, S.customer.lng, null, false);
        }
        setTimeout(function () { try { maps.map.invalidateSize(); } catch (e) {} }, 60);
      } else {
        buildMap();
      }
      return;
    }
    App.loadScript('js/leaflet.js?v=10', function (err) {
      if (err) {
        mapFallback('Map library could not load on this connection. GPS, coordinates and “Find my area” still work.');
        return;
      }
      buildMap();
    });
  }

  // Network-based location: reads the public IP and returns a city-level
  // point. Much coarser than GPS, but it works with no permissions and no
  // API key — the customer can drag the pin to their building afterwards.
  function netLocate() {
    var btn = el('locNet');
    var box = el('locInfo');
    if (box) box.classList.remove('warn');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ Finding your city…'; }
    fetch('https://ipwho.is/', { mode: 'cors' })
      .then(function (r) { return r && r.ok ? r.json() : null; })
      .then(function (j) {
        if (btn) { btn.disabled = false; btn.textContent = '🌐 My network location'; }
        if (!j || j.success === false || !isFinite(Number(j.latitude)) || !isFinite(Number(j.longitude))) {
          locNote('your network location could not be read. Use “Use my location” (GPS) instead.');
          return;
        }
        setLoc(Number(j.latitude), Number(j.longitude), null, false);
        S.geoApprox = true;
        S.feeEstimated = true;
        S.geoName = [j.city, j.region, j.country].filter(Boolean).join(', ');
        updateLocInfo();
        App.toast('Approximate location set ✓ — drag the pin to your building', 'ok');
      })
      .catch(function () {
        if (btn) { btn.disabled = false; btn.textContent = '🌐 My network location'; }
        locNote('your network location could not be read. Use “Use my location” (GPS) instead.');
      });
  }

  function openManual() {
    var d = el('locManual');
    if (d) { try { d.open = true; } catch (e) { d.setAttribute('open', ''); } }
  }

  // A calm, non-alarming notice inside the delivery-point box. The red toast
  // used to be the only feedback and it looked like the order itself failed.
  function locNote(msg) {
    var box = el('locInfo');
    if (!box) return;
    box.innerHTML = '<b>📍 Location unavailable.</b> ' + App.esc(msg);
  }

  function useMyLoc() {
    var btn = el('locBtn');
    var box = el('locInfo');
    if (box) box.classList.remove('warn');

    if (!navigator.geolocation) {
      locNote('This device does not support GPS.');
      return;
    }

    // Chrome and Firefox refuse geolocation on plain http. Say so in plain
    // words instead of leaking the browser's own error string.
    var insecure = !window.isSecureContext;

    if (btn) { btn.disabled = true; btn.textContent = '⏳ Locating…'; }
    navigator.geolocation.getCurrentPosition(function (pos) {
      if (btn) { btn.disabled = false; btn.textContent = '📍 Use my current location'; }
      setLoc(pos.coords.latitude, pos.coords.longitude, null, true);
      App.toast('Location found ✓', 'ok');
    }, function (err) {
      if (btn) { btn.disabled = false; btn.textContent = '📍 Use my current location'; }
      var code = err && err.code;
      var msg;
      if (insecure) {
        msg = 'this page is open on a non-secure (http) link, and phones only give GPS on https. ' +
          'Once the shop is opened as https://shop.fixfit.store the button will work.';
      } else if (code === 1) {
        msg = 'you blocked location for this site. Tap the padlock in the address bar, allow Location, then try again.';
      } else if (code === 2) {
        msg = 'the phone could not get a GPS fix. Move near a window and try again.';
      } else if (code === 3) {
        msg = 'it took too long to get a fix. Try again, or enter the coordinates below.';
      } else {
        msg = 'the phone did not return a location.';
      }
      locNote(msg + ' You can still type your area and address above — the delivery fee ' +
        'will be estimated from your area. You will not be charged the maximum fee just because GPS failed.');
      App.toast('Location unavailable — type your area above');
    }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 });
  }

  // Turn the typed address (area / block / street / building) into a delivery
  // point when GPS is unavailable. Used as the fallback so "Continue" can still
  // lock a location and calculate the distance-based delivery fee.
  function aiLocate(auto) {
    var addr = addressFromForm();
    if (!addr || !App.aiGeocode) {
      if (!auto) App.toast('Type your area first, then we can find it', 'err');
      return Promise.resolve(false);
    }
    var btn = el('locBtn');
    var aiBtn = el('locAi');
    if (btn) { btn.disabled = true; }
    if (aiBtn) { aiBtn.disabled = true; aiBtn.textContent = '⏳ Finding your area…'; }
    if (auto) locNote('GPS is off, so we are using your typed address to find the delivery point…');
    return App.aiGeocode(addr).then(function (g) {
      setLoc(g.lat, g.lng, null, false);
      S.geoApprox = true;
      S.feeEstimated = true;
      S.locAddress = addressFromForm();
      locNote('We found your area from the address you typed ✓ — delivery fee estimated at ' +
        App.fmtKD(feeNow()) + '. You can Continue now.');
      App.toast('Delivery point locked ✓', 'ok');
      return true;
    }).catch(function () {
      if (auto) locNote('We could not place that address automatically. Tap “Use my location”, or open the box below and paste the map coordinates.');
      else App.toast('Could not find that area — try GPS or enter coordinates', 'err');
      return false;
    }).then(function (ok) {
      if (btn) { btn.disabled = false; }
      if (aiBtn) { aiBtn.disabled = false; aiBtn.textContent = '✨ Find my area automatically'; }
      return ok;
    });
  }

  function validateStep2() {
    var n = (el('fName').value || '').trim();
    var p = (el('fPhone').value || '').trim();
    if (!n) { App.toast('Please enter your name', 'err'); el('fName').focus(); return false; }
    if (p.replace(/\D/g, '').length < 8) { App.toast('Please enter a valid phone number', 'err'); el('fPhone').focus(); return false; }
    S.customer.name = n;
    S.customer.phone = p;
    if (!(el('fArea').value || '').trim()) { App.toast('Please enter your area', 'err'); el('fArea').focus(); return false; }
    S.customer.address = addressFromForm();

    // Keep (or recompute) the shop→customer distance so the tiered delivery
    // fee is based on real kilometres, not a flat rate. Without GPS, estimate
    // from the typed area; if the area is unknown, say so clearly instead of
    // silently charging the maximum 5 KD tier.
    if (S.customer.lat != null && S.customer.lng != null) {
      var cc = App.cfg();
      S.distance = App.haversine(Number(cc.shopLat), Number(cc.shopLng), S.customer.lat, S.customer.lng);
      S.distance = Math.round(S.distance * 10) / 10;
    } else {
      var est = estimateFromArea(el('fArea').value);
      if (est) {
        S.distance = est.km;
        S.feeEstimated = true;
        S.geoApprox = true;
        S.locAddress = addressFromForm();
        locNote('GPS location not used — delivery fee estimated from your area (' + est.name +
          ', approx ' + est.km.toFixed(1) + ' km): ' + App.fmtKD(feeNow()) +
          '. The shop will confirm on WhatsApp if the exact fee differs.');
      } else {
        S.distance = null;
        S.feeEstimated = false;
        saveBuyer();
        return 'needLoc';
      }
    }

    saveBuyer();
    return true;
  }

  function renderPayment() {
    syncSel(App.Cart.list());
    var sel = selectedItems();
    var sub = subtotal();
    var fee = feeNow();
    var total = sub + fee;
    var cfg = App.cfg();
    var wamd = S.payment === 'wamd';
    if (el('s4Title')) el('s4Title').textContent = wamd ? 'Pay with WAMD' : 'Confirm your order';
    if (el('s4Help')) el('s4Help').textContent = wamd
      ? 'Pay the total amount below in your WAMD app.'
      : 'Check your order once. Pay cash when it arrives at your door.';
    if (el('wamdBox')) el('wamdBox').style.display = wamd ? 'block' : 'none';
    if (el('codBox')) el('codBox').hidden = wamd;
    if (el('s4Next')) el('s4Next').textContent = wamd ? 'I Have Paid →' : '✅ Place Order';
    if (el('wamdAmount')) el('wamdAmount').textContent = App.fmtKD(total);
    if (el('wSub')) el('wSub').textContent = App.fmtKD(sub);
    if (el('wFee')) el('wFee').textContent = feeKnown()
      ? App.fmtKD(fee) + (S.feeEstimated ? ' (estimated)' : '') : '—';
    if (el('wTotal')) el('wTotal').textContent = App.fmtKD(total);
    if (el('wamdName')) el('wamdName').textContent = cfg.wamdName || cfg.shopName || 'Shop account';
    if (el('wamdNumber')) el('wamdNumber').textContent = cfg.wamdNumber || cfg.ownerPhone || '—';
    if (el('codAmount')) el('codAmount').textContent = App.fmtKD(total);
    if (el('codSummary')) {
      el('codSummary').innerHTML =
        sel.map(function (x) {
          return '<div class="summary-line"><span>' + App.esc(x.name) + ' × ' + (x.qty || 1) + '</span><b>' +
            App.fmtKD(App.linePrice(x) * (x.qty || 1)) + '</b></div>';
        }).join('') +
        '<div class="summary-line"><span>Delivery' + (S.feeEstimated ? ' (estimated from area)' : '') +
          '</span><b>' + (feeKnown() ? App.fmtKD(fee) : 'to be confirmed') + '</b></div>' +
        '<div class="summary-line"><span>Deliver to</span><b>' + App.esc(S.customer.address || '—') + '</b></div>';
    }
    if (el('proofTotal')) el('proofTotal').textContent = App.fmtKD(total);
    if (el('proofAddr')) el('proofAddr').textContent = S.customer.address || '—';
    if (S.ss && S.ss.url && el('ssPrev')) {
      el('ssPrev').classList.add('on');
      el('ssPrevImg').src = S.ss.url;
    }
  }

  function setPay(method, silent) {
    S.payment = method;
    Array.prototype.forEach.call(document.querySelectorAll('.pay-opt'), function (o) {
      o.classList.toggle('on', o.getAttribute('data-pay') === method);
    });
    var w = el('wamdBox');
    if (w) w.style.display = method === 'wamd' ? 'block' : 'none';

    if (method === 'wamd' && !silent) {
      App.toast('WAMD details and the total will show on the next step');
    }
  }

  function ssPick() {
    var inp = el('ssFile');
    if (!inp || !inp.files || !inp.files[0]) return;
    var f = inp.files[0];
    if (f.size > 10 * 1024 * 1024) { App.toast('Image too large (max 10 MB)', 'err'); inp.value = ''; return; }
    var prog = el('ssProg'), bar = el('ssBar');
    prog.classList.add('on');
    bar.style.width = '5%';
    App.cloudUpload(f, function (p) { bar.style.width = p + '%'; }).then(function (media) {
      // Shrink hard right away: this same data URI is written to order_shots,
      // and the database rule rejects anything over ~400 KB.
      return App.makeVariant(media.url, 1000, 0.65).then(function (small) {
        if (small) media.url = small;
        return media;
      });
    }).then(function (media) {
      S.ss = media;
      bar.style.width = '100%';
      el('ssPrev').classList.add('on');
      el('ssPrevImg').src = media.url;
      prog.classList.remove('on');
      App.toast('Screenshot uploaded ✓', 'ok');
      setTimeout(function () { prog.classList.remove('on'); }, 400);
    }).catch(function (e) {
      prog.classList.remove('on');
      inp.value = '';
      App.toast(e.message, 'err');
    });
  }

  function ssRemove() {
    S.ss = null;
    var inp = el('ssFile');
    if (inp) inp.value = '';
    var p = el('ssPrev');
    if (p) p.classList.remove('on');
  }

  function setBtnLoading(btn, loading, text) {
    if (!btn) return;
    if (loading) {
      if (btn.dataset.old === undefined) btn.dataset.old = btn.textContent;
      btn.textContent = text || 'Please wait…';
      btn.disabled = true;
      btn.setAttribute('aria-busy', 'true');
    } else {
      btn.textContent = btn.dataset.old || 'Submit Order';
      btn.disabled = false;
      btn.removeAttribute('aria-busy');
      btn.classList.remove('is-loading');
      btn.style.removeProperty('--submit-progress');
    }
  }

  // Stage-by-stage progress so the customer always knows what is happening
  // and roughly how long it has been running.
  function startSubmitProgress(btn) {
    var started = Date.now();
    var STAGES = [
      { at: 0, label: 'Saving order to the shop…' },
      { at: 900, label: 'Confirming with the shop system…' },
      { at: 2400, label: 'Still working — check your connection…' }
    ];
    function stageFor(ms) {
      var s = STAGES[0];
      for (var i = 0; i < STAGES.length; i++) if (ms >= STAGES[i].at) s = STAGES[i];
      return s;
    }
    function tick() {
      var ms = Date.now() - started;
      var seconds = Math.floor(ms / 1000);
      var progress = Math.min(94, 10 + Math.round(ms / 90));
      btn.classList.add('is-loading');
      btn.style.setProperty('--submit-progress', progress + '%');
      btn.innerHTML = '<span class="spin" aria-hidden="true"></span>' +
        App.esc(stageFor(ms).label) +
        ' <b class="sec">' + seconds + 's</b>';
      var live = el('submitLive');
      if (live) live.textContent = stageFor(ms).label + ' ' + seconds + ' seconds elapsed.';
    }
    tick();
    var timer = setInterval(tick, 400);
    return function (finalLabel) {
      clearInterval(timer);
      btn.classList.remove('is-loading');
      btn.style.removeProperty('--submit-progress');
      if (finalLabel) {
        btn.innerHTML = '<span class="spin" aria-hidden="true"></span>' + App.esc(finalLabel);
        btn.disabled = true;
        btn.setAttribute('aria-busy', 'true');
      }
    };
  }

  function customerKey(phone) {
    var k = String(phone).replace(/\D/g, '');
    var fid = App.fbUid || '';
    if (!k || !fid) return '';
    return k + '_' + fid;
  }

  // Stock is deducted with a transaction per product, but only where the
  // admin published a numeric stockQty (empty/null = unlimited, untouched).
  // If any line cannot be covered, everything already deducted is put back
  // and the order is stopped before it is written.
  function rollbackStock(deducted) {
    return Promise.all((deducted || []).map(function (d) {
      return App.DB.ref('products/' + d.id + '/stockQty').transaction(function (cur) {
        return typeof cur === 'number' ? cur + d.qty : undefined;
      }).catch(function () {});
    }));
  }

  function deductStock(sel) {
    var byId = {};
    var lines = [];
    sel.forEach(function (x) {
      var id = String(x.id);
      if (!byId[id]) { byId[id] = { id: id, qty: 0, name: x.name || 'Product' }; lines.push(byId[id]); }
      byId[id].qty += Math.max(1, Number(x.qty) || 1);
    });
    var deducted = [];
    var chain = Promise.resolve();
    lines.forEach(function (line) {
      chain = chain.then(function () {
        var prod = App.getProduct ? App.getProduct(line.id) : null;
        if (!prod || typeof prod.stockQty !== 'number') return null;
        return App.DB.ref('products/' + line.id + '/stockQty').transaction(function (cur) {
          if (typeof cur !== 'number' || cur < line.qty) return undefined; // abort
          return cur - line.qty;
        }).then(function (res) {
          if (!res || !res.committed) {
            var e = new Error(line.name + ' is out of stock');
            e.stockOut = true;
            throw e;
          }
          deducted.push(line);
        });
      });
    });
    return chain.then(function () { return deducted; }).catch(function (e) {
      return rollbackStock(deducted).then(function () { throw e; });
    });
  }

  // Idempotency: one deterministic order id per checkout fingerprint,
  // persisted across reloads/retries. A double tap, a retry after a timeout
  // or a reload mid-submit therefore lands on the SAME orders/<id> node —
  // the database rules only allow creating it once (!data.exists), and the
  // existence check below stops a second stock deduction / stats count.
  function orderFingerprint(sel, sub, fee, total) {
    var raw = JSON.stringify({
      items: sel.map(function (x) { return [String(x.id), Number(x.qty || 1), App.linePrice(x)]; }),
      sub: sub, fee: fee, total: total, pay: S.payment,
      tid: S.payment === 'wamd' ? S.transferId : '',
      phone: S.customer.phone, addr: S.customer.address, km: S.distance
    });
    var h = 5381;
    for (var i = 0; i < raw.length; i++) h = ((h << 5) + h + raw.charCodeAt(i)) >>> 0;
    return 'fp' + h.toString(36) + '_' + raw.length;
  }
  function idemOrderId(fp) {
    try {
      var saved = JSON.parse(localStorage.getItem(App.scopedKey('sc_order_idem')) || 'null');
      if (saved && saved.fp === fp && saved.id) return saved.id;
    } catch (e) {}
    var id = 'o' + Date.now().toString(36) +
      Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 6);
    try { localStorage.setItem(App.scopedKey('sc_order_idem'), JSON.stringify({ fp: fp, id: id })); } catch (e) {}
    return id;
  }
  function clearIdem() {
    try { localStorage.removeItem(App.scopedKey('sc_order_idem')); } catch (e) {}
  }

  // Payment screenshot write. WAMD only — a COD order never carries one.
  // Awaited before WhatsApp opens so the shop message never claims a
  // screenshot that has not actually been saved yet.
  function writeShot(id, order) {
    if (S.payment !== 'wamd' || !S.ss || !S.ss.url) return Promise.resolve(true);
    try {
      if (localStorage.getItem('sc_shot_saved') === id) return Promise.resolve(true);
    } catch (e) {}
    return App.makeVariant(S.ss.url, 1000, 0.65)
      .then(function (small) {
        var url = small || S.ss.url;
        if (url.length > 390000) throw new Error('too large');
        return App.DB.ref('order_shots/' + id).set(url);
      })
      .then(function () {
        App.state.shotSaved = true;
        try { localStorage.setItem('sc_shot_saved', id); } catch (e) {}
        return true;
      })
      .catch(function () {
        order._shotFailed = true;
        App.toast('Payment screenshot could not be saved — send it in the WhatsApp chat instead', 'err');
        return false;
      });
  }

  function doSubmit() {
    var btn = S.payment === 'wamd' ? el('btnSubmit') : el('s4Next');
    if (S.submitting) {
      App.toast('Your order is already being submitted — please wait');
      return;
    }
    if (S.done) return;
    if (!signedIn()) {
      applyGate();
      App.toast('Please sign in with Google to place your order', 'err');
      return;
    }
    if (!window.App || !App.DB) {
      App.toast('Still connecting to the shop — please wait a second and try again', 'err');
      return;
    }
    if (App.connected === false) {
      App.toast('Shop connection is offline. Check internet and tap Submit again.', 'err');
      return;
    }
    var sel = selectedItems();
    if (!sel.length) { App.toast('No products selected', 'err'); goStep(1); return; }
    var stockErr = stockProblems(sel);
    if (stockErr.length) { App.toast(stockErr[0], 'err'); goStep(1); return; }
    if (!S.customer.name || !S.customer.phone) { App.toast('Missing details — go back a step', 'err'); goStep(2); return; }
    // The database now requires a non-empty address on every order — bail out
    // early with a clear message instead of letting the write get rejected.
    if (!String(S.customer.address || '').trim()) {
      App.toast('Delivery address is missing — go back a step', 'err');
      goStep(2);
      return;
    }
    if (!feeKnown()) {
      App.toast('Delivery fee is not calculated yet — set your location or area first', 'err');
      goStep(2);
      return;
    }
    S.transferId = el('fTransferId') ? el('fTransferId').value.trim() : S.transferId;
    if (S.payment === 'wamd' && !S.transferId) {
      App.toast('Please enter your WAMD transfer ID', 'err');
      goStep(5);
      if (el('fTransferId')) el('fTransferId').focus();
      return;
    }
    if (S.payment === 'wamd' && !(S.ss && typeof S.ss.url === 'string' &&
        (/^data:image\//i.test(S.ss.url) || /^https:\/\//i.test(S.ss.url)))) {
      App.toast('A WAMD payment screenshot is required — attach it first, then submit your order', 'err');
      goStep(5);
      var ssBox = el('ssBox');
      if (ssBox) {
        try { ssBox.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (e) {}
        ssBox.style.outline = '2px solid #dc2626';
        setTimeout(function () { ssBox.style.outline = ''; }, 2500);
      }
      return;
    }

    S.submitting = true;
    setBtnLoading(btn, true, 'Submitting order…');
    var stopProgress = startSubmitProgress(btn);

    var cfg = App.cfg();
    var sub = subtotal();
    var fee = feeNow();
    var total = sub + fee;
    var me = (window.AppAuth && AppAuth.profile && AppAuth.profile()) || {};

    var order = {
      items: sel.map(function (x) {
        return {
          id: x.id,
          productId: x.id,
          name: x.name,
          price: App.linePrice(x),
          qty: x.qty || 1,
          image: x.image || ''
        };
      }),
      subtotal: sub,
      deliveryFee: fee,
      deliveryFeeEstimated: !!S.feeEstimated,
      total: total,
      distanceKm: S.distance != null ? Math.round(S.distance * 10) / 10 : null,
      paymentMethod: S.payment,
      paymentStatus: S.payment === 'wamd' ? 'wamd_verify_pending' : 'cod_pending',
      stockDeducted: false,
      customer: {
        name: S.customer.name,
        phone: S.customer.phone,
        address: S.customer.address || '',
        lat: S.customer.lat,
        lng: S.customer.lng
      },
      // The account this order belongs to — what "My Orders" matches on.
      uid: me.uid || '',
      fid: App.fbUid || '',
      email: me.email || '',
      uname: me.name || S.customer.name || '',
      // COD never carries a screenshot, even if one was attached earlier.
      paymentScreenshot: (S.payment === 'wamd' && S.ss) ? { inline: 1 } : null,
      paymentTransferId: S.payment === 'wamd' ? S.transferId : '',
      status: 'new',
      whatsappSent: false,
      createdAt: firebase.database.ServerValue.TIMESTAMP
    };

    var fp = orderFingerprint(sel, sub, fee, total);
    var id = idemOrderId(fp);
    order.id = id;
    order.idempotencyKey = id;
    var ref = App.DB.ref('orders/' + id);

    var deducted = [];
    var freshSave = false;
    var savePromise = ref.once('value').then(function (snap) {
      if (snap && snap.exists()) {
        // Same checkout already saved (double tap / retry / reload):
        // reuse it — no second stock deduction, no second stats count.
        var existing = snap.val() || order;
        existing.id = id;
        return existing;
      }
      freshSave = true;
      return deductStock(sel).then(function (done) {
        deducted = done;
        order.stockDeducted = deducted.length > 0;
        var myIdsWrites = [];
        if (App.fbUid) {
          myIdsWrites.push(App.DB.ref('stats/myorders/' + App.fbUid + '/' + id).set(true).catch(function () {}));
        }
        var accUid = me.uid || '';
        if (accUid && accUid !== App.fbUid) {
          myIdsWrites.push(App.DB.ref('stats/myorders/' + accUid + '/' + id).set(true).catch(function () {}));
        }
        return Promise.all([ref.set(order)].concat(myIdsWrites)).then(function () { return order; });
      });
    });
    var saveTimeout = new Promise(function (_, reject) {
      setTimeout(function () {
        var e = new Error('The connection is taking too long.');
        e.isTimeout = true;
        reject(e);
      }, 15000);
    });

    Promise.race([savePromise, saveTimeout]).then(function (savedOrder) {
      stopProgress('Order saved ✓');
      var ts = Date.now();
      var rev = Number(savedOrder.total) || total;

      if (freshSave) {
        var SV = firebase.database.ServerValue;
        var addRev = Math.round(rev * 1000) / 1000;
        App.DB.ref('stats/daily/' + App.todayKey()).update({
          orders: SV.increment(1),
          revenue: SV.increment(addRev)
        }).catch(function () {});
        App.DB.ref('stats/allTime').update({
          orders: SV.increment(1),
          revenue: SV.increment(addRev)
        }).catch(function () {});
        var ck = customerKey(S.customer.phone);
        if (ck) {
          App.DB.ref('stats/customers/' + ck).update({
            fid: App.fbUid || '',
            name: S.customer.name,
            phone: S.customer.phone,
            orders: SV.increment(1),
            revenue: SV.increment(addRev),
            lastOrder: ts
          }).catch(function () {});
        }
      }

      // Auto-save the phone the customer typed during checkout into their
      // profile, so next time they never have to fill it in again.
      try {
        var prof = window.AppAuth && AppAuth.profile && AppAuth.profile();
        if (S.customer.phone && prof && !String(prof.phone || '').trim() && AppAuth.save) {
          AppAuth.save({ phone: S.customer.phone });
        }
      } catch (e) {}

      // Screenshot first, WhatsApp second: showDone auto-opens WhatsApp, so
      // the write must finish (or fail loudly) before it runs.
      return writeShot(id, savedOrder).then(function () {
        S.submitting = false;
        clearIdem();
        saveBuyer();
        App.Cart.removeIds(sel.map(function (x) { return x.id; }));
        showDone(id, rev, savedOrder, cfg);
      });
    }).catch(function (e) {
      if (e && e.isTimeout) {
        // The write may still land. Keep the submit locked and keep the
        // idempotency id: a reload/retry reuses the same order node instead
        // of creating a duplicate, and stock is not rolled back under an
        // order that may exist.
        stopProgress('Still saving — do not submit again');
        App.toast('Connection is slow — your order may already be saved. ' +
          'Wait a minute, then check My Orders before ordering again.', 'err');
        return;
      }
      S.submitting = false;
      stopProgress();
      setBtnLoading(btn, false);
      if (deducted.length) rollbackStock(deducted);
      if (e && e.stockOut) {
        App.toast(e.message + ' — your order was not submitted', 'err');
        goStep(1);
        renderCart();
      } else {
        App.toast('Could not save order: ' + (e.message || 'please try again'), 'err');
      }
    });
  }

  function doneSummaryHTML(order) {
    var c = order.customer || {};
    var rows = (order.items || []).map(function (it) {
      return '<div class="summary-line"><span>' + App.esc(it.name) +
        ' <i class="x">×' + Number(it.qty || 1) + '</i></span>' +
        '<b>' + App.fmtKD(Number(it.price) * Number(it.qty)) + '</b></div>';
    }).join('');

    return '<div class="done-sum">' +
      '<div class="ds-sec">' +
        '<h4>📦 Items ordered</h4>' + rows +
        '<div class="tot-row"><span>Subtotal</span><b>' + App.fmtKD(order.subtotal) + '</b></div>' +
        '<div class="tot-row"><span>Delivery' + (order.deliveryFeeEstimated ? ' (estimated)' : '') + '</span><b>' + App.fmtKD(order.deliveryFee) + '</b></div>' +
        '<div class="tot-row big"><span>Total paid</span><span>' + App.fmtKD(order.total) + '</span></div>' +
      '</div>' +
      '<div class="ds-sec">' +
        '<h4>👤 Your details</h4>' +
        '<div class="summary-line"><span>Name</span><b>' + App.esc(c.name || '—') + '</b></div>' +
        '<div class="summary-line"><span>Phone</span><b>' + App.esc(c.phone || '—') + '</b></div>' +
        '<div class="summary-line"><span>Address</span><b>' + App.esc(c.address || '—') + '</b></div>' +
        '<div class="summary-line"><span>Payment</span><b>' +
          (order.paymentMethod === 'wamd' ? '📲 WAMD' : '💵 Cash on Delivery') + '</b></div>' +
        (order.paymentTransferId ? '<div class="summary-line"><span>Transfer ID</span><b>' + App.esc(order.paymentTransferId) + '</b></div>' : '') +
        '<div class="summary-line"><span>Screenshot</span><b>' +
          (order.paymentScreenshot ? '<span class="ok-t">📸 uploaded ✓</span>' : '<span class="muted-t">not needed</span>') +
        '</b></div>' +
      '</div>' +
    '</div>';
  }


  function fallbackCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      App.toast('Order details copied ✓', 'ok');
    } catch (e) {
      App.toast('Could not copy — select the text manually', 'err');
    }
    document.body.removeChild(ta);
  }

  function showDone(id, total, order, cfg) {
    if (S.done) return;
    var done = el('doneView');
    var flow = el('orderFlow');
    S.done = true;
    if (flow) flow.style.display = 'none';
    if (done) done.style.display = 'block';

    el('doneId').textContent = '#' + String(id).slice(-8).toUpperCase();
    el('doneTotal').textContent = App.fmtKD(total);

    var sum = el('doneSummary');
    if (sum) sum.innerHTML = doneSummaryHTML(order);

    var waWrap = el('doneWa');
    var link = null;
    // ONE switch, set in the panel: send order details to WhatsApp.
    var waAuto = cfg.whatsappAuto === true || cfg.whatsappSubmitEnabled === true;
    if (waAuto) {
      link = App.waLink(cfg.whatsappNumber || cfg.ownerPhone, App.buildWaMessage(order, cfg));
    }

    var msgText = link ? App.buildWaMessage(order, cfg) : '';
    var copyBtn = el('doneCopy');
    if (copyBtn) {
      copyBtn.onclick = function () {
        var txt = msgText || App.buildWaMessage(order, cfg);
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(txt).then(function () {
            App.toast('Order details copied ✓', 'ok');
          }).catch(function () { fallbackCopy(txt); });
        } else {
          fallbackCopy(txt);
        }
      };
    }

    var shareWrap = el('doneShare');
    if (shareWrap) {
      if (order.paymentMethod === 'wamd' && order.paymentScreenshot && S.ss && S.ss.url) shareWrap.style.display = 'flex';
      else shareWrap.style.display = 'none';
    }

    if (link && waWrap) {
      waWrap.style.display = 'flex';
      var btn = el('doneWaBtn');
      btn.href = link;
      btn.onclick = function () {
        App.DB.ref('orders/' + id).update({ whatsappSent: true }).catch(function () {});
      };
      // The panel has ONE switch for this. On = jump straight to WhatsApp
      // (a beat only, so the confirmation can paint first). Off = nothing
      // automatic; the button below does the same job by hand.
      if (cfg.whatsappAuto === true || cfg.whatsappSubmitEnabled === true) {
        setTimeout(function () { openWhatsApp(link, id, order, cfg); }, 100);
      }
    } else if (waWrap) {
      waWrap.style.display = 'none';
      var note = el('doneNote');
      if (note) note.textContent = 'Your order is saved in the shop system. The shop will contact you on your phone number.';
    }

    try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (e) {}
    App.toast('Order placed successfully ✓', 'ok');
  }

  // Product photos and the payment screenshot are stored as data URIs, which
  // a wa.me link cannot carry. Turn them into real files so the phone's share
  // sheet can hand them to WhatsApp attached to the order card.
  function dataUriToFile(url, name) {
    if (!url || !/^data:/.test(url)) return null;
    try {
      var b64 = url.split(',')[1] || '';
      var bin = atob(b64);
      var bytes = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      var mime = url.slice(5, url.indexOf(';')) || 'image/jpeg';
      var ext = mime.indexOf('png') > -1 ? 'png' : (mime.indexOf('webp') > -1 ? 'webp' : 'jpg');
      return new File([bytes], name + '.' + ext, { type: mime });
    } catch (e) { return null; }
  }

  function openWhatsApp(link, id, order, cfg) {
    App.DB.ref('orders/' + id).update({ whatsappSent: true }).catch(function () {});
    var files = [];
    var img = null;
    (order.items || []).forEach(function (it) { if (!img && it && it.image) img = it.image; });
    if (img) { var pf = dataUriToFile(img, 'product-photo'); if (pf) files.push(pf); }
    if (order.paymentMethod === 'wamd' && S.ss && S.ss.url) { var sf = dataUriToFile(S.ss.url, 'payment-screenshot'); if (sf) files.push(sf); }
    var text = App.buildWaMessage(order, cfg || App.cfg(), files.length > 0);
    var canShare = files.length && navigator.share && navigator.canShare && navigator.canShare({ files: files });
    if (canShare) {
      navigator.share({ files: files, text: text }).then(function () {
        App.toast('Order details sent to WhatsApp ✓', 'ok');
      }).catch(function () { location.href = link; });
      return;
    }
    location.href = link;
  }

  // WhatsApp text links cannot carry a file — hand the screenshot to the
  // phone's share sheet instead, which opens WhatsApp with the image attached.
  function shareScreenshot() {
    if (S.payment !== 'wamd' || !S.ss || !S.ss.url) return;
    if (!/^data:/.test(S.ss.url)) { window.open(S.ss.url, '_blank', 'noopener'); return; }
    var b64 = S.ss.url.split(',')[1] || '';
    var bin = atob(b64);
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    var mime = S.ss.url.indexOf('webp') > -1 ? 'image/webp' : 'image/jpeg';
    var file = new File([bytes], 'payment-screenshot.' + (mime === 'image/webp' ? 'webp' : 'jpg'), { type: mime });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      navigator.share({ files: [file], text: 'Payment screenshot for my order' }).catch(function () {});
    } else {
      var a = document.createElement('a');
      a.href = S.ss.url;
      a.download = 'payment-screenshot.jpg';
      a.click();
      App.toast('Screenshot downloaded — attach it in the WhatsApp chat', 'ok');
    }
  }

  function boot() {
    var list = el('cartList');

    var s1n = el('s1Next');
    if (s1n) s1n.addEventListener('click', function () {
      // Re-base on the live basket right before moving on: another tab, the
      // cloud copy or a repair may have re-keyed the lines since the last paint.
      syncSel(App.Cart.list());
      var sel = selectedItems();
      if (!sel.length) { App.toast('Select at least one product', 'err'); renderCart(); return; }
      var bad = stockProblems(sel);
      if (bad.length) { App.toast(bad[0], 'err'); renderCart(); return; }
      goStep(2);
    });
    var s1b = el('s1Back');
    if (s1b) s1b.addEventListener('click', function () { location.href = 'index.html'; });

    var locBtn = el('locBtn');
    if (locBtn) locBtn.addEventListener('click', useMyLoc);

    var s2n = el('s2Next');
    if (s2n) s2n.addEventListener('click', function () {
      var v = validateStep2();
      if (v === true) { goStep(3); return; }
      if (v !== 'needLoc') return;
      // Unknown area and no GPS: try placing the typed address, and if that
      // fails tell the customer plainly instead of charging the maximum fee.
      s2n.disabled = true;
      aiLocate(true).then(function (ok) {
        s2n.disabled = false;
        if (ok && validateStep2() === true) { goStep(3); return; }
        locNote('We could not estimate the delivery fee for this area. Tap “Use my current ' +
          'location”, or check the area name spelling. We will not charge you the maximum ' +
          '5 KD fee without a location.');
        App.toast('Delivery fee could not be estimated — set your location or check the area', 'err');
        if (el('fArea')) el('fArea').focus();
      });
    });

    // Any address edit after a pin/estimate invalidates that location.
    ['fArea', 'fBlock', 'fStreet', 'fBuilding'].forEach(function (fid) {
      var inp = el(fid);
      if (!inp) return;
      inp.addEventListener('input', function () {
        if ((S.customer.lat != null || S.feeEstimated) && addressFromForm() !== S.locAddress) {
          invalidateLoc();
        }
      });
    });
    var s2b = el('s2Back');
    if (s2b) s2b.addEventListener('click', function () { goStep(1); });

    Array.prototype.forEach.call(document.querySelectorAll('.pay-opt'), function (o) {
      o.addEventListener('click', function () {
        // Choosing a method only selects it. The customer must tap
        // "Continue to confirm" to advance — an accidental tap on the card
        // used to skip the summary entirely.
        setPay(o.getAttribute('data-pay')); renderPayment(); try{saveDraft();}catch(e){}
      });
    });

    var s3n = el('s3Next');
    if (s3n) s3n.addEventListener('click', function () { syncSel(App.Cart.list()); if (!selectedItems().length) { App.toast('Select at least one product','err'); goStep(1); return; } goStep(4); });
    var s4b = el('s4Back');
    if (s4b) s4b.addEventListener('click', function () { goStep(3); });
    var s4n = el('s4Next');
    if (s4n) s4n.addEventListener('click', function () {
      if (S.payment === 'wamd') goStep(5);
      else doSubmit();
    });
    var s5b = el('s5Back');
    if (s5b) s5b.addEventListener('click', function () { goStep(4); });
    var payNow = el('wamdPayNow');
    if (payNow) payNow.addEventListener('click', function () {
      var num = el('wamdNumber') ? el('wamdNumber').textContent.trim() : '';
      var amt = el('wamdAmount') ? el('wamdAmount').textContent.trim() : '';
      var txt = num + '  ' + amt;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(txt).then(function () {
          App.toast('WAMD number and amount copied ✓ — paste in your bank app', 'ok');
        }).catch(function () { App.toast('Send ' + amt + ' to ' + num); });
      } else {
        App.toast('Send ' + amt + ' to ' + num);
      }
    });

    var ssBox = el('ssBox'), ssFile = el('ssFile');
    if (ssBox && ssFile) {
      ssBox.addEventListener('click', function () { ssFile.click(); });
      ssFile.addEventListener('change', ssPick);
    }
    var ssX = el('ssRemove');
    if (ssX) ssX.addEventListener('click', ssRemove);

    var s3b = el('s3Back');
    if (s3b) s3b.addEventListener('click', function () { goStep(2); });

    var ftid = el('fTransferId'); if (ftid) ftid.addEventListener('input', function(){ S.transferId = ftid.value.trim(); try{saveDraft();}catch(e){} });
    var btnSubmit = el('btnSubmit');
    if (btnSubmit) btnSubmit.addEventListener('click', doSubmit);

    var shareBtn = el('doneShareBtn');
    if (shareBtn) shareBtn.addEventListener('click', shareScreenshot);

    var backHome = el('doneHome');


    // WAMD account name / number live in the database — re-render the payment
    // step whenever the admin changes them.
    App.on('config', function () { renderPayment(); });

    var gBtn = el('lgGoogle');
    if (gBtn) gBtn.addEventListener('click', function () {
      if (window.AppAuth) AppAuth.signIn(location.pathname + location.search);
    });

    if (window.AppAuth) App.on('auth', function () { applyGate(); fillFromProfile(); });

    // The basket is written from four places (this page, the header cart, the
    // AI product cards and the signed-in cloud copy) and the stock flag can
    // change underneath it — repaint or at least re-base the selection.
    function rebake() {
      if (S.step === 1 && !S.done) renderCart();
      else { syncSel(App.Cart.list()); renderPayment(); }
    }
    App.on('cart', rebake);
    App.on('products', rebake);

    window.addEventListener('pageshow', function(){ syncSel(App.Cart.list()); if (S.step===1) renderCart(); renderPayment(); });
    restoreDraft();
    applyGate();
    fillFromProfile();

    var qp = new URLSearchParams(location.search);
    setPay(S.payment, true);
    if (qp.get('payment') === 'wamd' || qp.get('paid') === '1') {
      S.payment = 'wamd'; setPay('wamd', true);
      goStep(4);
    } else if (S.restoreStep && S.restoreStep > 1 && signedIn() && App.Cart.list().length) {
      goStep(S.restoreStep);
    } else {
      goStep(1);
    }
    renderPayment();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
