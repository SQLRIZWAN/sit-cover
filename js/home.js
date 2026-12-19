(function () {
  'use strict';

  var currentCat = 'home';
  var query = '';

  function paramCat() {
    try {
      var v = new URLSearchParams(location.search).get('cat');
      return v || 'home';
    } catch (e) { return 'home'; }
  }

  function syncUrl() {
    try {
      var url = location.pathname + (currentCat === 'home' ? '' : '?cat=' + encodeURIComponent(currentCat));
      history.replaceState(null, '', url);
    } catch (e) {}
  }

  function renderTabs() {
    var bar = document.getElementById('tabsBar');
    if (!bar) return;
    var cats = App.catList();
    var items = [{ id: 'home', name: 'Home', icon: '🏠' }];
    cats.forEach(function (c) { items.push({ id: c.id, name: c.name, icon: c.icon || '🛍️' }); });

    var found = false;
    items.forEach(function (i) { if (i.id === currentCat) found = true; });
    if (!found) currentCat = 'home';

    bar.innerHTML = '<div class="wrap"><div class="tabs-in">' + items.map(function (i) {
      return '<button class="tab' + (i.id === currentCat ? ' on' : '') + '" data-cat="' + App.esc(i.id) + '">' +
        App.iconHTML(i.icon, 'tab-ico') + '<span>' + App.esc(i.name) + '</span></button>';
    }).join('') + '</div></div>';

    Array.prototype.forEach.call(bar.querySelectorAll('.tab'), function (btn) {
      btn.addEventListener('click', function () {
        currentCat = btn.getAttribute('data-cat');
        // Picking a category leaves search mode, so the tab the customer
        // tapped is exactly the list they see.
        if (query) {
          query = '';
          var s = document.getElementById('productSearch');
          if (s) s.value = '';
        }
        renderTabs();
        renderGrid();
        syncUrl();
      });
    });
  }

  function catName(id) {
    var c = (App.state.categories || {})[id];
    return (c && c.name) ? String(c.name) : '';
  }

  function cardHTML(p) {
    var m = App.firstMedia(p);
    var thumb = m ? App.mediaThumb(m, 400) : '';
    var isVideo = (m && m.type === 'video') || p.videoFirst === true;
    var out = p.inStock === false;
    var d = App.discountOf(p);

    var media;
    if (thumb) {
      media = '<img src="' + App.esc(thumb) + '" alt="' + App.esc(p.name) + '" loading="lazy" decoding="async">' +
        (isVideo ? '<span class="p-play"><span><svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg></span></span>' : '');
    } else {
      media = '<div style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;font-size:34px;">🛍️</div>';
    }

    return '<a class="p-card" href="product.html?id=' + encodeURIComponent(p.id) + '">' +
      (out ? '<span class="badge">Out of Stock</span>' : '') +
      (d && !out ? '<span class="badge off">-' + d.pct + '%</span>' : '') +
      '<div class="p-media">' + media + '</div>' +
      '<div class="p-body">' +
        '<div class="p-cat">' + App.esc(catName(p.categoryId) || 'Product') + '</div>' +
        '<div class="p-name">' + App.esc(p.name) + '</div>' +
        '<div class="p-price">' + App.priceHTML(p) + '</div>' +
      '</div>' +
    '</a>';
  }

  // Search runs over the WHOLE catalog (name + category + description),
  // never just the open tab / the 30 home items. Every typed word must
  // match somewhere; name hits rank above category/description hits.
  function searchList(all) {
    var words = query.split(/\s+/).filter(Boolean);
    var scored = [];
    all.forEach(function (p) {
      var name = String(p.name || '').toLowerCase();
      var cat = catName(p.categoryId).toLowerCase();
      var desc = String(p.description || '').toLowerCase();
      var hay = name + ' ' + cat + ' ' + desc;
      var score = 0;
      for (var i = 0; i < words.length; i++) {
        if (hay.indexOf(words[i]) < 0) return;
        if (name.indexOf(words[i]) === 0) score += 5;
        else if (name.indexOf(words[i]) > -1) score += 3;
        else if (cat.indexOf(words[i]) > -1) score += 2;
        else score += 1;
      }
      if (name.indexOf(query) > -1) score += 4;
      scored.push({ p: p, score: score });
    });
    scored.sort(function (a, b) { return b.score - a.score; });
    return scored.map(function (x) { return x.p; });
  }

  function updateHead(count) {
    var h = document.querySelector('.sect-head h2');
    if (!h) return;
    h.textContent = query
      ? count + (count === 1 ? ' result' : ' results') + ' for \u201C' + query + '\u201D'
      : 'Our Products';
  }

  function renderGrid() {
    var grid = document.getElementById('productGrid');
    if (!grid) return;

    if (!App.loaded.products) {
      if (loadTimedOut) { showLoadError(); return; }
      grid.innerHTML = skeletonHTML();
      return;
    }

    var all = App.prodList();
    var list;
    if (query) {
      list = searchList(all);
    } else if (currentCat === 'home') {
      // Home uses a round-robin catalogue: one item from every category,
      // then the second item from every category, and so on (up to 30).
      var groups = {};
      var groupOrder = [];
      all.forEach(function (p) {
        var key = p.categoryId || '__uncategorized';
        if (!groups[key]) { groups[key] = []; groupOrder.push(key); }
        groups[key].push(p);
      });
      list = [];
      for (var round = 0; round < 30 && list.length < 30; round++) {
        var added = false;
        groupOrder.forEach(function (key) {
          if (groups[key][round] && list.length < 30) {
            list.push(groups[key][round]);
            added = true;
          }
        });
        if (!added) break;
      }
    } else {
      list = all.filter(function (p) { return p.categoryId === currentCat; });
    }
    updateHead(list.length);

    if (!list.length) {
      if (query) {
        grid.innerHTML = '<div class="empty"><div class="big">🔍</div><b>No product found for \u201C' + App.esc(query) + '\u201D</b>' +
          'Try a shorter word, or send a photo to our assistant and it will find the closest match.</div>';
      } else if (!all.length) {
        grid.innerHTML = '<div class="empty"><div class="big">🛍️</div><b>No products yet</b>' +
          'New items will appear here as soon as they are added from the admin panel.</div>';
      } else {
        grid.innerHTML = '<div class="empty"><div class="big">📦</div><b>Nothing in this category yet</b>' +
          'Check the Home tab to see all products, or pick another category.</div>';
      }
      return;
    }

    grid.innerHTML = list.map(cardHTML).join('');
  }

  function skeletonHTML() {
    var one = '<div class="p-card" style="pointer-events:none">' +
      '<div class="p-media" style="background:linear-gradient(90deg,#eef2f7 25%,#e2e8f0 50%,#eef2f7 75%);background-size:200% 100%;animation:fadeUp 1s infinite alternate"></div>' +
      '<div class="p-body"><div class="p-cat">…</div><div class="p-name">Loading products…</div><div class="p-price">—</div></div></div>';
    return one + one + one + one;
  }

  currentCat = paramCat();

  var search = document.getElementById('productSearch');
  if (search) {
    search.addEventListener('input', function () { query = search.value.trim().toLowerCase(); renderGrid(); });
    search.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && search.value) { search.value = ''; query = ''; renderGrid(); }
    });
  }

  App.on('categories', function () { renderTabs(); });
  App.on('products', function () { renderTabs(); renderGrid(); });

  var loadTimedOut = false;
  function showLoadError() {
    var g = document.getElementById('productGrid');
    if (!g) return;
    g.innerHTML = '<div class="empty"><div class="big">📡</div><b>Live data is slow right now</b>' +
      'Could not reach the shop database. Check your internet, then retry.' +
      '<button class="btn-retry" type="button">Retry</button></div>';
    var b = g.querySelector('.btn-retry');
    if (b) b.addEventListener('click', function () { location.reload(); });
  }
  setTimeout(function () {
    if (App.loaded.products) return;
    loadTimedOut = true;
    showLoadError();
  }, 9000);

  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a.p-card');
    if (a) a.style.transform = 'scale(.98)';
    setTimeout(function () { if (a) a.style.transform = ''; }, 150);
  });
})();
