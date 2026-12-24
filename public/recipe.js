(function () {
  var rc = window.rc;
  var params = new URLSearchParams(window.location.search);
  var id = params.get('id');
  var recipe = null;
  var factor = parseFloat(params.get('scale')) > 0 ? parseFloat(params.get('scale')) : 1;
  var checked = null; // the last inventory check, for the current scale
  var skipped = {}; // ingredient ids marked "not needed" this time
  var using = {}; // ingredient id -> { item id: true } for the sources ticked "Use this"

  function plural(n, w) { return n + ' ' + w + (n === 1 ? '' : 's'); }

  function expiryText(row) {
    var d = row.expires_in_days;
    if (d == null) return null;
    if (d < 0) return { text: 'expired ' + plural(-d, 'day') + ' ago \u2014 your call: use it or replace it', cls: 'expired' };
    if (d === 0) return { text: 'expires today', cls: 'soon' };
    return { text: 'expires in ' + plural(d, 'day'), cls: d <= 3 ? 'soon' : 'ok' };
  }

  // 0.06 lb reads badly: small pounds show as ounces, small kg as grams.
  function amountText(n, unit) {
    if (unit === 'lb' && n < 1) { n *= 16; unit = 'oz'; }
    if (unit === 'kg' && n < 1) { n *= 1000; unit = 'g'; }
    var r = n >= 10 ? Math.round(n) : Math.round(n * 10) / 10;
    return rc.fmt(r) + (unit ? ' ' + unit : '');
  }

  function usageText(row) {
    var u = row.usage;
    if (!u || u.used == null) return '';
    var have = amountText(u.have, u.unit);
    var used = amountText(u.used, u.unit);
    var s = 'have ' + have;
    if (u.unit && row.status !== 'cant_compare') {
      s += ' \u00b7 uses ' + used;
      if (u.percent_of_package != null && isFinite(u.percent_of_package) && u.percent_of_package > 100 && row.status === 'have') {
        s += ' (' + rc.fmt(Math.round(u.percent_of_package / 10) / 10) + ' packages)';
      } else if (u.percent_of_package != null && isFinite(u.percent_of_package) && u.percent_of_package <= 100) {
        var p = u.percent_of_package;
        s += ' (' + (p < 1 ? '<1' : p >= 10 ? Math.round(p) : (Math.round(p * 10) / 10)) + '% of a ' + (row.matched.unit || 'package') + ')';
      }
    }
    return s;
  }

  // Everything in stock, fetched once, for the "used something else" search.
  var stockCache = null;
  function loadStock() {
    if (stockCache) return Promise.resolve(stockCache);
    return rc.apiFetch('/items').then(function (items) {
      var seen = {};
      stockCache = items.filter(function (it) { return it.status === 'active'; }).filter(function (it) {
        var k = String(it.name || '').toLowerCase();
        return seen[k] ? false : (seen[k] = true);
      }).sort(function (a, b) { return String(a.name).toLowerCase() < String(b.name).toLowerCase() ? -1 : 1; });
      return stockCache;
    }).catch(function () { return []; });
  }
  function words(t) { return String(t || '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).map(function (w) { return w.length > 3 && w.slice(-1) === 's' ? w.slice(0, -1) : w; }); }
  // Typed text: every typed word starts a word of the item's name. Nothing
  // typed: items sharing a word with the ingredient (chocolate chips ->
  // milk chocolate chips), best overlap first.
  function suggestions(text, ingName, stock) {
    var typed = words(text);
    var want = words(ingName);
    var out;
    if (typed.length) {
      out = stock.filter(function (it) {
        var iw = words(it.name);
        return typed.every(function (w) { return iw.some(function (x) { return x.indexOf(w) === 0; }); });
      });
    } else {
      out = stock.map(function (it) {
        var iw = words(it.name);
        return { it: it, n: want.filter(function (w) { return iw.indexOf(w) >= 0; }).length };
      }).filter(function (x) { return x.n > 0; }).sort(function (a, b) { return b.n - a.n; }).map(function (x) { return x.it; });
    }
    return out.slice(0, 8);
  }

  // "Used something else?": an optional note added while prepping. Nothing
  // is asked for up front; tap to add one, tap the note to change it.
  function subLine(g) {
    var wrap = rc.el('div', 'sub-line no-print');
    function show() {
      wrap.textContent = '';
      var btn = rc.el('button', 'sub-btn', g.sub_note ? 'Used instead: ' + g.sub_note : 'Used something else?');
      btn.type = 'button';
      if (g.sub_note) btn.classList.add('has-note');
      btn.addEventListener('click', edit);
      wrap.appendChild(btn);
    }
    function edit() {
      wrap.textContent = '';
      var holder = rc.el('div', 'name-wrap sub-wrap');
      var box = rc.el('input', 'sub-input');
      box.type = 'text';
      box.maxLength = 200;
      box.autocomplete = 'off';
      box.value = g.sub_note || '';
      box.placeholder = 'Search your items, or type what you used';
      box.setAttribute('aria-label', 'What you used instead of ' + g.name);
      var list = rc.el('ul', 'pick-list');
      list.hidden = true;
      holder.appendChild(box); holder.appendChild(list);
      var save = rc.el('button', 'small', 'Save');
      save.type = 'button';
      function hide() { list.hidden = true; list.textContent = ''; }
      function showList() {
        loadStock().then(function (stock) {
          var hits = suggestions(box.value, g.name, stock);
          list.textContent = '';
          if (!hits.length) { list.hidden = true; return; }
          hits.forEach(function (it) {
            var li = rc.el('li', 'pick');
            li.appendChild(rc.el('strong', null, it.name));
            if (it.location) li.appendChild(rc.el('span', 'muted', ' \u2014 ' + it.location));
            li.addEventListener('pointerdown', function (e) { e.preventDefault(); box.value = it.name; hide(); });
            list.appendChild(li);
          });
          list.hidden = false;
        });
      }
      function done() {
        var note = box.value.trim();
        rc.apiFetch('/recipes/' + encodeURIComponent(recipe.id) + '/ingredients/' + g.id + '/sub',
          { method: 'POST', body: JSON.stringify({ note: note }) })
          .then(function (r) { g.sub_note = r.sub_note; show(); })
          .catch(function (ex) { alert(ex.message); });
      }
      save.addEventListener('click', done);
      box.addEventListener('input', showList);
      box.addEventListener('focus', showList);
      box.addEventListener('blur', function () { setTimeout(hide, 150); });
      box.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); done(); } if (e.key === 'Escape') show(); });
      wrap.appendChild(holder); wrap.appendChild(save);
      box.focus();
    }
    show();
    return wrap;
  }

  function render() {
    document.getElementById('rTitle').textContent = recipe.title;
    document.title = 'BackOfFridge - ' + recipe.title;
    var photo = document.getElementById('rPhoto');
    photo.hidden = !recipe.has_image;
    if (recipe.has_image) { photo.src = '/api/recipes/' + recipe.id + '/image?v=' + encodeURIComponent(recipe.image_version || ''); photo.alt = recipe.title; }
    document.getElementById('editLink').href = 'recipe-edit.html?id=' + recipe.id;
    var meta = [];
    if (recipe.servings) meta.push('serves ' + rc.fmt(recipe.servings) + (factor !== 1 ? ' (scaled \u00d7' + rc.fmt(factor) + ')' : ''));
    if (recipe.servings_basis) meta.push(recipe.servings_basis);
    document.getElementById('rMeta').textContent = meta.join(' \u00b7 ');
    document.getElementById('servingsBox').value = recipe.servings ? rc.fmt(recipe.servings) : '';
    Array.prototype.forEach.call(document.querySelectorAll('[data-scale]'), function (b) {
      b.classList.toggle('active', parseFloat(b.getAttribute('data-scale')) === factor);
    });

    var ul = document.getElementById('ingList');
    ul.textContent = '';
    var rowsById = {};
    if (checked) checked.rows.forEach(function (r) { rowsById[r.id] = r; });
    recipe.ingredients.forEach(function (g) {
      var li = rc.el('li', 'ing-item');
      var main = rc.el('div', 'ing-line');
      main.appendChild(rc.el('span', 'ing-qty', g.display));
      main.appendChild(rc.el('span', 'ing-text', ' ' + g.name + (g.brand_only ? ' (this brand)' : '') + (g.prep ? ', ' + g.prep : '') +
        (g.alternatives && g.alternatives.length ? ' (or ' + g.alternatives.join(', ') + ')' : '')));
      li.appendChild(main);
      li.appendChild(subLine(g));
      if (g.check_notes) li.appendChild(rc.el('div', 'ing-note', 'Doesn\u2019t scale evenly \u2014 check the notes.'));
      var row = rowsById[g.id];
      if (row) li.appendChild(checkLine(g, row));
      ul.appendChild(li);
    });

    var steps = document.getElementById('stepList');
    steps.textContent = '';
    (recipe.steps || []).forEach(function (s) { steps.appendChild(rc.el('li', null, s)); });
    document.getElementById('equipBox').hidden = !(recipe.equipment && recipe.equipment.length);
    document.getElementById('equip').textContent = (recipe.equipment || []).join(', ');
    var notes = recipe.notes || {};
    var keys = Object.keys(notes);
    document.getElementById('notesBox').hidden = !keys.length;
    var nb = document.getElementById('notes');
    nb.textContent = '';
    keys.forEach(function (k) { nb.appendChild(rc.el('p', null, (k && k !== 'notes' && k !== 'nutrition_basis' ? k + ' ' : '') + notes[k])); });
    document.getElementById('rSource').textContent = recipe.source ? 'Source: ' + recipe.source : '';
  }

  var STATUS = { have: ['\u2713 Have', 'ok'], short: ['Not enough', 'warn'], missing: ['Not in inventory', 'bad'],
    cant_compare: ['In stock, can\u2019t compare units', 'warn'], always: ['Always on hand', 'ok'], to_taste: ['\u2713 Have', 'ok'] };

  // Fills the need from the ticked sources in order (soonest to expire
  // first): a source is used up before the next one is touched. Returns
  // { used: {item id: amount}, left: still needed } in the recipe's unit.
  function allocate(row, ticked) {
    var left = row.need_qty == null ? 0 : row.need_qty;
    var used = {};
    row.supply.forEach(function (s) {
      if (!ticked[s.item_id] || s.have == null || left <= 1e-9) return;
      var take = Math.min(s.have, left);
      used[s.item_id] = take;
      left -= take;
    });
    return { used: used, left: left > 1e-9 ? left : 0 };
  }

  // Starting choice: the sources that expire soonest, until the need is covered.
  function defaultTicks(row) {
    var ticks = {};
    var left = row.need_qty == null ? 0 : row.need_qty;
    row.supply.forEach(function (s) {
      if (s.have == null || left <= 1e-9) return;
      ticks[s.item_id] = true;
      left -= s.have;
    });
    return ticks;
  }

  function cupText(n, unit) {
    // Under a cup reads better in tablespoons ("7 tbsp", not "0.44 cup").
    if (unit === 'cup' && n < 1 && n > 0) { n *= 16; unit = 'tbsp'; n = Math.round(n * 4) / 4; }
    var r = Math.round(n * 100) / 100;
    return rc.fmt(r) + (unit ? ' ' + unit : '');
  }

  // Several things can supply this ingredient: each gets its own row with a
  // bar showing how much of what you have would be used, and a "Use this"
  // you can tick on more than one (the first is used up, then the next).
  function supplyBox(g, row) {
    var box = rc.el('div', 'check-line supply');
    var ticks = using[g.id] || (using[g.id] = defaultTicks(row));
    var alloc = allocate(row, ticks);
    var covered = alloc.left <= 1e-9 && row.need_qty != null;
    var top = rc.el('div', 'check-top');
    top.appendChild(rc.el('strong', covered ? 'sup-ok' : 'sup-warn',
      row.status === 'cant_compare' ? 'Can\u2019t compare units' : covered ? '\u2713 Covered' : 'Not covered yet'));
    if (row.need_qty != null && !covered && row.status !== 'cant_compare') {
      top.appendChild(rc.el('span', null, ' \u00b7 still need ' + cupText(alloc.left, g.unit)));
    }
    box.appendChild(top);

    row.supply.forEach(function (s) {
      var on = !!ticks[s.item_id];
      var line = rc.el('div', 'src' + (on ? ' on' : ''));
      var main = rc.el('div', 'src-main');
      main.appendChild(rc.el('b', null, s.name));
      var have = (s.unit && !/^\d/.test(s.unit) ? s.quantity + ' ' + s.unit : s.quantity + (s.unit ? ' \u00d7 ' + s.unit : ''));
      var bits = ['have ' + have];
      if (s.have != null && s.map) bits.push('gives about ' + cupText(s.have, g.unit));
      main.appendChild(rc.el('span', 'muted', bits.join(' \u00b7 ')));
      var u = alloc.used[s.item_id] || 0;
      var pct = s.have ? Math.min(100, (u / s.have) * 100) : 0;
      var bar = rc.el('div', 'bar');
      var fill = rc.el('i');
      fill.style.width = pct + '%';
      bar.appendChild(fill);
      main.appendChild(bar);
      var note;
      if (s.have == null) note = 'can\u2019t compare units';
      else if (on && u > 0) note = 'uses ' + cupText(u, g.unit) + ' \u2014 ' + (pct >= 99.5 ? 'all of it' : (pct < 1 ? '<1' : Math.round(pct)) + '% of it');
      else if (on) note = 'not needed (already covered)';
      else if (row.need_qty) note = 'would cover ' + (s.have >= row.need_qty ? 'all of it' : 'about ' + Math.round((s.have / row.need_qty) * 100) + '% of what\u2019s needed');
      else note = '';
      main.appendChild(rc.el('span', on && u > 0 ? 'ok' : 'muted', note));
      if (s.expires_in_days != null) {
        var ex = expiryText(s);
        main.appendChild(rc.el('span', 'check-exp ' + ex.cls, ex.text));
      }
      line.appendChild(main);
      var btn = rc.el('button', 'use-btn' + (on ? ' on' : ''), on ? 'Using \u2713' : 'Use this');
      btn.type = 'button';
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      btn.addEventListener('click', function () {
        if (ticks[s.item_id]) delete ticks[s.item_id]; else ticks[s.item_id] = true;
        renderCheck();
      });
      line.appendChild(btn);
      box.appendChild(line);
    });
    var acts = rc.el('div', 'check-actions');
    (row.suggested || []).forEach(function (sg) {
      var yes = rc.el('button', 'small', 'Counts as \u201c' + g.name + '\u201d: ' + sg.name + '?');
      yes.type = 'button';
      yes.addEventListener('click', function () { accept(g, sg.id); });
      acts.appendChild(yes);
    });
    var skip = rc.el('button', 'small', skipped[g.id] ? 'Needed after all' : 'Not needed');
    skip.type = 'button';
    skip.addEventListener('click', function () { skipped[g.id] = !skipped[g.id]; renderCheck(); });
    acts.appendChild(skip);
    box.appendChild(acts);
    return box;
  }

  function checkLine(g, row) {
    if (row.supply) return supplyBox(g, row);
    var box = rc.el('div', 'check-line status-' + (STATUS[row.status] || ['', ''])[1]);
    var label = (STATUS[row.status] || ['', ''])[0];
    if (row.status === 'to_taste') label = '\u2713 Have';
    if (row.status === 'missing' && g.qty_min == null) label = 'To taste, but none in inventory';
    var top = rc.el('div', 'check-top');
    top.appendChild(rc.el('strong', null, label));
    if (row.matched) top.appendChild(rc.el('span', null, ' \u00b7 ' + row.matched.name + (row.via_alternative ? ' (instead of ' + g.name + ')' : '')));
    box.appendChild(top);
    var detail = usageText(row);
    if (row.status === 'short' && row.short_by > 0) {
      detail = (detail ? detail + ' \u00b7 ' : '') + 'short by about ' + amountText(row.short_by_display != null ? row.short_by_display : row.short_by, row.usage && row.usage.unit);
    }
    if (detail) box.appendChild(rc.el('div', 'check-detail', detail));
    var ex = expiryText(row);
    if (ex) box.appendChild(rc.el('div', 'check-exp ' + ex.cls, ex.text));

    if (row.status === 'missing' || row.status === 'short' || row.status === 'cant_compare') {
      var acts = rc.el('div', 'check-actions');
      (row.suggested || []).forEach(function (s) {
        var yes = rc.el('button', 'small', 'Counts as \u201c' + g.name + '\u201d: ' + s.name + '?');
        yes.type = 'button';
        yes.addEventListener('click', function () { accept(g, s.id); });
        acts.appendChild(yes);
      });
      if (row.status === 'missing') {
        var found = rc.el('a', 'recipe-btn', 'Found it \u2014 add to inventory');
        found.href = 'index.html#add=' + encodeURIComponent(g.name);
        acts.appendChild(found);
      }
      var skip = rc.el('button', 'small', skipped[g.id] ? 'Needed after all' : 'Not needed');
      skip.type = 'button';
      skip.addEventListener('click', function () { skipped[g.id] = !skipped[g.id]; renderCheck(); });
      acts.appendChild(skip);
      box.appendChild(acts);
      if (skipped[g.id]) box.classList.add('skipped');
    }
    return box;
  }

  function accept(g, itemId) {
    rc.apiFetch('/recipes/' + recipe.id + '/ingredients/' + g.id + '/accept', { method: 'POST', body: JSON.stringify({ item_id: itemId }) })
      .then(runCheck).catch(function (err) { alert(err.message); });
  }

  function renderCheck() {
    render();
    var s = checked.summary;
    var box = document.getElementById('summary');
    box.hidden = false;
    var bits = [];
    bits.push(s.missing ? plural(s.missing, 'ingredient') + ' missing' : 'Nothing missing');
    if (s.short) bits.push(s.short + ' short');
    if (s.cant_compare) bits.push(s.cant_compare + ' to check by eye');
    if (s.expired) bits.push(s.expired + ' expired');
    if (s.expiring) bits.push(s.expiring + ' expiring soon');
    box.textContent = bits.join(' \u00b7 ');
    var need = checked.rows.filter(function (r) { return ['missing', 'short', 'cant_compare'].indexOf(r.status) !== -1 && !skipped[r.id]; });
    document.getElementById('listBox').hidden = !need.length;
  }

  function load() {
    return rc.apiFetch('/recipes/' + encodeURIComponent(id) + '?scale=' + factor).then(function (r) {
      recipe = r;
      if (checked) return runCheck();
      render();
    });
  }

  function runCheck() {
    return rc.apiFetch('/recipes/' + encodeURIComponent(id) + '/check?scale=' + factor).then(function (c) {
      checked = c;
      renderCheck();
    });
  }

  function setScale(f) {
    factor = f;
    var url = new URL(window.location.href);
    url.searchParams.set('scale', String(f));
    history.replaceState(null, '', url.pathname + url.search);
    skipped = {};
    using = {};
    load().catch(function (err) { alert(err.message); });
  }

  Array.prototype.forEach.call(document.querySelectorAll('[data-scale]'), function (b) {
    b.addEventListener('click', function () { setScale(parseFloat(b.getAttribute('data-scale'))); });
  });
  document.getElementById('servingsBox').addEventListener('change', function () {
    var n = rc.parseAmount(this.value);
    var base = recipe && recipe.servings / recipe.factor;
    if (!n || !n.min || !base) { render(); return; }
    setScale(n.min / base);
  });
  document.getElementById('checkBtn').addEventListener('click', function () {
    runCheck().catch(function (err) { alert(err.message); });
  });
  document.getElementById('prepBtn').addEventListener('click', function () { window.Prep.open(recipe, factor); });
  document.getElementById('printBtn').addEventListener('click', function () { window.print(); });
  document.getElementById('toListBtn').addEventListener('click', function () {
    var skip = Object.keys(skipped).filter(function (k) { return skipped[k]; }).map(Number);
    rc.apiFetch('/recipes/' + encodeURIComponent(id) + '/missing-to-list?scale=' + factor, { method: 'POST', body: JSON.stringify({ skip: skip }) })
      .then(function (r) {
        var msg = document.getElementById('toListMsg');
        msg.hidden = false;
        msg.textContent = r.added
          ? 'Put ' + plural(r.added, 'thing') + ' on the shopping list.' + (r.already.length ? ' Already there: ' + r.already.join(', ') + '.' : '')
          : r.already.length ? 'Already on the shopping list: ' + r.already.join(', ') + '.' : 'Nothing to add.';
      }).catch(function (err) { alert(err.message); });
  });

  rc.start(function () {
    if (!id) { window.location.href = 'recipes.html'; return; }
    load().catch(function (err) { alert(err.message); window.location.href = 'recipes.html'; });
  });
})();
