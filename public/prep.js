// Prep mode: walk through a recipe one ingredient at a time, pick what to
// use from the inventory, sort out what's missing, then (after cooking)
// take what was used out of inventory. Opened from the recipe page:
//   Prep.open(recipe, factor)    recipe as the page has it (scaled), factor
//
// Per ingredient: the matching items you have are ticked for you
// (soonest to expire first); "Something else" searches your items. If
// nothing is in stock it asks, in turn: look through your items yourself?
// is it in the cabinet and was missed (add it)? otherwise put it on the
// shopping list (names you've bought before are suggested), skip it, or
// note what you used instead. The plan is kept on this device so a
// half-finished prep can be picked up again.
(function () {
  var rc = window.rc;
  var recipe, factor, rows, stock, locations, state, root, body;

  function plural(n, w) { return n + ' ' + w + (n === 1 ? '' : 's'); }
  function amt(n, unit) {
    if (n == null) return '';
    var r = n >= 10 ? Math.round(n) : Math.round(n * 100) / 100;
    return rc.fmt(r) + (unit ? ' ' + unit : '');
  }
  function storeKey() { return 'bof-prep-' + recipe.id + '-' + factor; }
  function save() { try { localStorage.setItem(storeKey(), JSON.stringify(state)); } catch (e) {} }
  function loadSaved() { try { return JSON.parse(localStorage.getItem(storeKey())); } catch (e) { return null; } }
  function clearSaved() { try { localStorage.removeItem(storeKey()); } catch (e) {} }

  function needOf(g) { return g.scaled && g.scaled.qty_max != null ? g.scaled.qty_max : null; }
  function rowOf(g) { return rows[g.id] || {}; }

  // ---- per-ingredient plan ----------------------------------------------
  // picks: items to use, in order. have = how much of the recipe's unit the
  // item holds (null when unknown); ticked = in the plan.
  function planFor(g) {
    var p = state.ing[g.id];
    if (p) return p;
    var row = rowOf(g);
    var need = needOf(g);
    var left = need == null ? 0 : need;
    var picks = (row.matches || []).map(function (m) {
      var take = false;
      if (need != null && left > 1e-9) { take = true; left -= m.have == null ? left : m.have; }
      return { item_id: m.item_id, name: m.name, location: m.location, have: m.have, ticked: take, kind: 'match', expiry: m.expiry, days: m.expires_in_days };
    });
    p = state.ing[g.id] = { picks: picks, skip: false, list: null, stage: 'main', noteSub: true };
    return p;
  }

  // Who gives how much: ticked picks in order, each up to what it has; an item
  // whose amount isn't known takes whatever is left.
  function allocate(g, p) {
    var need = needOf(g);
    var left = need == null ? 0 : need;
    var out = [];
    p.picks.forEach(function (k) {
      if (!k.ticked) return;
      var take = need == null ? 0 : k.have == null ? left : Math.min(k.have, left);
      out.push({ pick: k, amount: take });
      left -= take;
    });
    return { alloc: out, left: left > 1e-9 ? left : 0 };
  }

  function usedInstead(g, p) {
    // Only a real swap counts: a close match or something else you searched out,
    // not an item you just added under the ingredient's own name.
    return p.picks.filter(function (k) {
      return k.ticked && (k.kind === 'maybe' || k.kind === 'other') && words(k.name).join(' ') !== words(g.name).join(' ');
    }).map(function (k) { return k.name; });
  }

  // ---- screens --------------------------------------------------------------
  function shell() {
    root = rc.el('div', 'prep-overlay');
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-label', 'Prep ' + recipe.title);
    document.body.appendChild(root);
    document.body.classList.add('prep-open');
  }
  function close() {
    save();
    if (root) root.remove();
    root = null;
    document.body.classList.remove('prep-open');
  }
  function frame(title, sub, pct) {
    root.textContent = '';
    var head = rc.el('div', 'prep-head');
    var x = rc.el('button', 'prep-close', '\u2715');
    x.type = 'button';
    x.setAttribute('aria-label', 'Close prep');
    x.addEventListener('click', close);
    var t = rc.el('div', 'prep-title');
    t.appendChild(rc.el('strong', null, title));
    if (sub) t.appendChild(rc.el('span', 'muted', sub));
    head.appendChild(t); head.appendChild(x);
    root.appendChild(head);
    if (pct != null) {
      var bar = rc.el('div', 'prep-bar');
      var fill = rc.el('div', 'prep-bar-fill');
      fill.style.width = pct + '%';
      bar.appendChild(fill);
      root.appendChild(bar);
    }
    body = rc.el('div', 'prep-body');
    root.appendChild(body);
    root.scrollTop = 0;
    return body;
  }
  function btn(text, cls, fn) {
    var b = rc.el('button', cls || 'prep-btn', text);
    b.type = 'button';
    b.addEventListener('click', fn);
    return b;
  }
  function nav(back, next) {
    var n = rc.el('div', 'prep-nav');
    if (back) n.appendChild(back);
    if (next) n.appendChild(next);
    body.appendChild(n);
  }

  function showIngredient() {
    var g = recipe.ingredients[state.idx];
    var p = planFor(g);
    var row = rowOf(g);
    var need = needOf(g);
    frame('Ingredient ' + (state.idx + 1) + ' of ' + recipe.ingredients.length, recipe.title, (state.idx / recipe.ingredients.length) * 100);
    var card = rc.el('div', 'prep-card');
    card.appendChild(rc.el('div', 'prep-ing', g.display + ' ' + g.name));
    if (g.prep) card.appendChild(rc.el('div', 'muted', g.prep));
    body.appendChild(card);

    var prev = state.idx > 0 ? btn('\u2190 Back', 'prep-btn ghost', function () { state.idx--; save(); showIngredient(); }) : null;
    var last = state.idx === recipe.ingredients.length - 1;
    function go() { if (last) showReview(); else { state.idx++; save(); showIngredient(); } }
    var next = btn(last ? 'Review \u2192' : 'Next \u2192', 'prep-btn primary', go);

    if (row.status === 'always') {
      card.appendChild(rc.el('p', null, 'Always on hand \u2014 nothing to do here.'));
      nav(prev, next);
      return;
    }
    if (p.skip) {
      card.appendChild(rc.el('p', null, 'Skipping this one.'));
      card.appendChild(btn('Undo skip', 'prep-btn ghost', function () { p.skip = false; save(); showIngredient(); }));
      nav(prev, next);
      return;
    }

    // What you'd use.
    var picks = p.picks;
    if (picks.length) {
      var h = rc.el('div', 'prep-sub', need == null ? 'To taste \u2014 you have:' : 'Use from what you have:');
      card.appendChild(h);
      picks.forEach(function (k) {
        var line = rc.el('label', 'prep-pick');
        var cb = rc.el('input');
        cb.type = 'checkbox';
        cb.checked = k.ticked;
        cb.addEventListener('change', function () { k.ticked = cb.checked; save(); showIngredient(); });
        var text = rc.el('span', 'prep-pick-text');
        text.appendChild(rc.el('strong', null, k.name));
        var bits = [];
        if (k.location) bits.push(k.location);
        if (k.have != null && g.unit) bits.push('has ' + amt(k.have, g.unit));
        if (k.kind === 'maybe') bits.push('close match');
        if (k.kind === 'new') bits.push('just added');
        if (k.expiry === 'expired') bits.push('expired ' + plural(-k.days, 'day') + ' ago');
        else if (k.days != null) bits.push(k.days === 0 ? 'expires today' : 'expires in ' + plural(k.days, 'day'));
        if (bits.length) text.appendChild(rc.el('span', 'muted', bits.join(' \u00b7 ')));
        line.appendChild(cb); line.appendChild(text);
        card.appendChild(line);
      });
    }
    var a = allocate(g, p);
    var anyTicked = picks.some(function (k) { return k.ticked; });
    if (need != null && anyTicked) {
      card.appendChild(rc.el('p', a.left ? 'prep-warn' : 'prep-ok', a.left ? 'Still need ' + amt(a.left, g.unit) + ' more.' : '\u2713 Covered.'));
    }

    // Something else / maybes.
    var maybes = (row.suggested || []).filter(function (s) { return !picks.some(function (k) { return k.item_id === s.id; }); });
    if (maybes.length && p.stage !== 'search' && (!anyTicked || a.left)) {
      card.appendChild(rc.el('div', 'prep-sub', 'Could one of these be it?'));
      maybes.forEach(function (s) {
        card.appendChild(btn('Use ' + s.name, 'prep-btn ghost wide', function () {
          picks.push({ item_id: s.id, name: s.name, location: '', have: null, ticked: true, kind: 'maybe' });
          save(); showIngredient();
        }));
      });
    }

    // Nothing ticked, or still short: the "find it" chain.
    var needsMore = need != null && (!anyTicked || a.left > 0);
    if (needsMore || (need == null && !picks.length)) findIt(card, g, p, a, need);
    else {
      var swap = usedInstead(g, p);
      if (swap.length) {
        var lab = rc.el('label', 'prep-note');
        var c2 = rc.el('input');
        c2.type = 'checkbox';
        c2.checked = p.noteSub;
        c2.addEventListener('change', function () { p.noteSub = c2.checked; save(); });
        lab.appendChild(c2);
        lab.appendChild(document.createTextNode(' Note on the recipe: used ' + swap.join(', ') + ' instead'));
        card.appendChild(lab);
      }
      card.appendChild(btn('Something else\u2026', 'prep-btn ghost wide', function () { p.stage = 'search'; save(); showIngredient(); }));
      if (p.stage === 'search') findIt(card, g, p, a, need);
    }
    if (p.list) card.appendChild(rc.el('p', 'prep-ok', 'On the list: ' + p.list.name + (p.list.qty ? ' (' + amt(p.list.qty, p.list.unit) + ')' : '')));
    nav(prev, next);
  }

  // The chain for something not in stock (or not enough of it).
  function findIt(card, g, p, a, need) {
    var left = need == null ? null : a.left;
    var short = left != null && left > 0 && p.picks.some(function (k) { return k.ticked; });
    var box = rc.el('div', 'prep-find');
    card.appendChild(box);
    var what = short ? 'the rest (' + amt(left, g.unit) + ')' : g.name;

    if (p.stage === 'main' || p.stage === 'ask') {
      box.appendChild(rc.el('p', 'prep-q', short ? 'Not quite enough.' : 'Not in your inventory.'));
      box.appendChild(btn('Look through my items', 'prep-btn wide', function () { p.stage = 'search'; save(); showIngredient(); }));
      box.appendChild(btn('Skip looking', 'prep-btn ghost wide', function () { p.stage = 'cabinet'; save(); showIngredient(); }));
      return;
    }
    if (p.stage === 'search') {
      box.appendChild(rc.el('p', 'prep-q', 'Search your items for ' + what + ':'));
      var s = rc.el('input', 'prep-input');
      s.type = 'text'; s.placeholder = 'Search your items'; s.autocomplete = 'off';
      s.setAttribute('aria-label', 'Search your items');
      var res = rc.el('div', 'prep-results');
      box.appendChild(s); box.appendChild(res);
      function list() {
        res.textContent = '';
        var q = words(s.value);
        var want = words(g.name);
        var hits = q.length ? stock.filter(function (it) {
          var iw = words(it.name);
          return q.every(function (w) { return iw.some(function (x) { return x.indexOf(w) === 0; }); });
        }) : stock.filter(function (it) {
          var iw = words(it.name);
          return want.some(function (w) { return iw.indexOf(w) >= 0; });
        });
        hits = hits.filter(function (it) { return !p.picks.some(function (k) { return k.item_id === it.id; }); }).slice(0, 8);
        hits.forEach(function (it) {
          var b = btn('', 'prep-result', function () {
            p.picks.push({ item_id: it.id, name: it.name, location: it.location || '', have: null, ticked: true, kind: 'other' });
            p.stage = 'main'; save(); showIngredient();
          });
          b.appendChild(rc.el('strong', null, it.name));
          if (it.location) b.appendChild(rc.el('span', 'muted', ' \u2014 ' + it.location));
          res.appendChild(b);
        });
        if (!hits.length) res.appendChild(rc.el('p', 'muted', q.length ? 'Nothing in stock matches \u201c' + s.value.trim() + '\u201d.' : 'Type to search.'));
      }
      s.addEventListener('input', list);
      list();
      box.appendChild(btn('It\u2019s not there', 'prep-btn ghost wide', function () { p.stage = 'cabinet'; save(); showIngredient(); }));
      return;
    }
    if (p.stage === 'cabinet') {
      box.appendChild(rc.el('p', 'prep-q', 'Take a look around: is ' + (short ? 'more ' : '') + g.name + ' in the cabinet, and just got missed?'));
      box.appendChild(btn('Yes \u2014 add it to my items', 'prep-btn wide', function () { p.stage = 'add'; save(); showIngredient(); }));
      box.appendChild(btn('No, I can\u2019t find it', 'prep-btn ghost wide', function () { p.stage = 'gone'; save(); showIngredient(); }));
      return;
    }
    if (p.stage === 'add') {
      box.appendChild(rc.el('p', 'prep-q', 'Add it to your items:'));
      var nm = rc.el('input', 'prep-input'); nm.type = 'text'; nm.value = g.name; nm.setAttribute('aria-label', 'Name');
      var row2 = rc.el('div', 'prep-row2');
      var qty = rc.el('input', 'prep-input'); qty.type = 'text'; qty.value = '1'; qty.setAttribute('inputmode', 'decimal'); qty.setAttribute('aria-label', 'How many');
      var size = rc.el('input', 'prep-input'); size.type = 'text'; size.placeholder = 'size, e.g. 12 oz (optional)'; size.setAttribute('aria-label', 'Size');
      row2.appendChild(qty); row2.appendChild(size);
      var loc = rc.el('select', 'prep-input'); loc.setAttribute('aria-label', 'Where is it');
      var none = rc.el('option', null, 'Where is it?'); none.value = ''; loc.appendChild(none);
      locations.forEach(function (l) { var o = rc.el('option', null, l); o.value = l; loc.appendChild(o); });
      var msg = rc.el('p', 'prep-warn'); msg.hidden = true;
      [nm, row2, loc, msg].forEach(function (x) { box.appendChild(x); });
      box.appendChild(btn('Add and use it', 'prep-btn primary wide', function () {
        var n = rc.parseAmount(qty.value);
        if (!nm.value.trim()) { msg.textContent = 'It needs a name.'; msg.hidden = false; return; }
        if (!n || !(n.min > 0)) { msg.textContent = 'Check how many.'; msg.hidden = false; return; }
        rc.apiFetch('/items', { method: 'POST', body: JSON.stringify({ name: nm.value.trim(), quantity: n.min, unit: size.value.trim(), location: loc.value }) })
          .then(function (it) {
            stock.push(it);
            p.picks.push({ item_id: it.id, name: it.name, location: it.location || '', have: null, ticked: true, kind: 'new' });
            p.stage = 'main'; save(); showIngredient();
          }).catch(function (ex) { msg.textContent = ex.message; msg.hidden = false; });
      }));
      box.appendChild(btn('Back', 'prep-btn ghost wide', function () { p.stage = 'cabinet'; save(); showIngredient(); }));
      return;
    }
    // gone: list it, skip it, or say what you used instead.
    box.appendChild(rc.el('p', 'prep-q', 'Still can\u2019t find ' + what + '. What now?'));
    var listBox = rc.el('div', 'prep-listbox');
    var ln = rc.el('input', 'prep-input'); ln.type = 'text'; ln.value = p.list ? p.list.name : g.name; ln.setAttribute('aria-label', 'Name for the shopping list');
    listBox.appendChild(ln);
    box.appendChild(btn(p.list ? 'Change what\u2019s on the list' : 'Put it on the shopping list', 'prep-btn wide', function () {
      listBox.hidden = !listBox.hidden;
      if (!listBox.hidden) ln.focus();
    }));
    listBox.hidden = true;
    box.appendChild(listBox);
    var chosen = null;
    if (window.NameSuggest) {
      NameSuggest.attach(ln, { onPick: function (pr) { chosen = pr; }, note: function (pr) { return pr.bought > 1 ? 'bought ' + pr.bought + ' times' : 'bought before'; } });
    }
    listBox.appendChild(btn('Add to list', 'prep-btn primary wide', function () {
      if (!ln.value.trim()) return;
      var qtyNeed = short ? left : need;
      p.list = { name: ln.value.trim(), barcode: chosen && chosen.name === ln.value.trim() ? chosen.barcode : null,
        qty: qtyNeed != null ? Math.round(qtyNeed * 100) / 100 : null, unit: qtyNeed != null ? g.unit : '', done: false };
      save(); showIngredient();
    }));
    box.appendChild(btn('Skip it', 'prep-btn ghost wide', function () { p.skip = true; save(); showIngredient(); }));
    box.appendChild(btn('I used something else\u2026', 'prep-btn ghost wide', function () { p.stage = 'search'; save(); showIngredient(); }));
  }

  function words(t) {
    return String(t || '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).map(function (w) { return w.length > 3 && w.slice(-1) === 's' ? w.slice(0, -1) : w; });
  }

  // ---- review and cooked it ---------------------------------------------------
  function usesList() {
    var uses = [];
    recipe.ingredients.forEach(function (g) {
      var p = state.ing[g.id];
      if (!p || p.skip || rowOf(g).status === 'always') return;
      allocate(g, p).alloc.forEach(function (x) {
        if (x.amount > 0) uses.push({ ingredient_id: g.id, item_id: x.pick.item_id, amount: Math.round(x.amount * 10000) / 10000 });
      });
    });
    return uses;
  }

  function showReview() {
    frame('Ready to cook', recipe.title, 100);
    var card = rc.el('div', 'prep-card');
    body.appendChild(card);
    var toList = [];
    var ul = rc.el('ul', 'prep-summary');
    recipe.ingredients.forEach(function (g) {
      var p = state.ing[g.id];
      var row = rowOf(g);
      var li = rc.el('li');
      li.appendChild(rc.el('strong', null, g.name));
      var bits;
      if (row.status === 'always') bits = ['always on hand'];
      else if (!p) bits = ['not looked at'];
      else if (p.skip) bits = ['skipped'];
      else {
        var a = allocate(g, p);
        bits = a.alloc.map(function (x) { return (x.amount > 0 ? amt(x.amount, g.unit) + ' ' : '') + x.pick.name; });
        if (needOf(g) != null && a.left) bits.push('still short ' + amt(a.left, g.unit));
        if (!bits.length) bits = ['nothing chosen'];
        if (p.list) { bits.push('on the list'); toList.push(p); }
      }
      li.appendChild(rc.el('span', 'muted', ' \u2014 ' + bits.join(', ')));
      ul.appendChild(li);
    });
    card.appendChild(ul);

    var pending = toList.filter(function (p) { return !p.list.done; });
    var msg = rc.el('p', 'prep-ok'); msg.hidden = true;
    if (toList.length) {
      var lb = btn(pending.length ? 'Add ' + plural(pending.length, 'thing') + ' to the shopping list' : '\u2713 On the shopping list', 'prep-btn wide', function () {
        var work = pending.slice();
        (function nextOne() {
          var p = work.shift();
          if (!p) { save(); showReview(); return; }
          rc.apiFetch('/trips/list/entries', { method: 'POST', body: JSON.stringify({ name: p.list.name, barcode: p.list.barcode || undefined, quantity: p.list.qty, unit: p.list.unit, source: 'manual' }) })
            .then(function () { p.list.done = true; nextOne(); })
            .catch(function (ex) { alert(ex.message); });
        })();
      });
      lb.disabled = !pending.length;
      card.appendChild(lb);
    }
    card.appendChild(msg);

    var uses = usesList();
    if (state.cooked_id) {
      card.appendChild(rc.el('p', 'prep-ok', '\u2713 Inventory updated.'));
      adjustSection(card);
      card.appendChild(btn('Undo \u201cCooked it\u201d', 'prep-btn ghost wide', function () {
        rc.apiFetch('/recipes/cooked/' + state.cooked_id + '/undo', { method: 'POST' }).then(function (r) {
          state.cooked_id = null; state.cooked_items = []; save();
          alert(r.restored.length + ' put back' + (r.skipped.length ? '; ' + r.skipped.length + ' changed since, left alone.' : '.'));
          showReview();
        }).catch(function (ex) { alert(ex.message); });
      }));
    } else {
      card.appendChild(btn('Cooked it \u2014 update my inventory', 'prep-btn primary wide', function () { preview(uses); }));
      card.appendChild(rc.el('p', 'muted', 'Do this after you\u2019ve cooked. You\u2019ll see exactly what comes out of inventory first.'));
    }
    nav(btn('\u2190 Back', 'prep-btn ghost', function () { state.idx = recipe.ingredients.length - 1; showIngredient(); }),
      btn('Close', 'prep-btn ghost', close));
  }

  // After cooking: the math may say a jug is gone while some is left (or the
  // other way round). Each changed item can be set to what's really there.
  function leftText(it) {
    var a = it.after;
    if (a.status === 'consumed') return 'used up';
    var pct = a.tracking_mode === 'fill_level' && a.fill_percent != null;
    return amt(a.quantity) + (it.item_unit ? ' \u00d7 ' + it.item_unit : '') + (pct ? ', open one at ' + a.fill_percent + '%' : '');
  }
  function adjustSection(card) {
    var items = state.cooked_items || [];
    if (!items.length) return;
    card.appendChild(rc.el('div', 'prep-sub', 'What\u2019s actually left?'));
    card.appendChild(rc.el('p', 'muted', 'The numbers are a good guess. If a jug or bag isn\u2019t really how the math says, set it here.'));
    items.forEach(function (it) {
      var row = rc.el('div', 'prep-adjust');
      var top = rc.el('div', 'prep-adjust-top');
      var t = rc.el('span', 'prep-pick-text');
      t.appendChild(rc.el('strong', null, it.item));
      t.appendChild(rc.el('span', 'muted', leftText(it)));
      top.appendChild(t);
      var form = rc.el('div', 'prep-adjust-form');
      form.hidden = true;
      top.appendChild(btn('Adjust', 'prep-btn ghost small-btn', function () { form.hidden = !form.hidden; }));
      row.appendChild(top);
      var qty = rc.el('input', 'prep-input'); qty.type = 'text'; qty.setAttribute('inputmode', 'decimal');
      qty.value = String(it.after.quantity); qty.setAttribute('aria-label', 'How many are left');
      var fl = form.appendChild(rc.el('label', 'prep-adjust-label', it.item_unit ? 'How many \u201c' + it.item_unit + '\u201d are left?' : 'How many are left?'));
      fl.appendChild(qty);
      var pct = null;
      if (it.after.tracking_mode === 'fill_level') {
        pct = rc.el('input', 'prep-input'); pct.type = 'text'; pct.setAttribute('inputmode', 'numeric');
        pct.value = it.after.fill_percent == null ? '' : String(it.after.fill_percent); pct.setAttribute('aria-label', 'Percent left in the open one');
        var pl = form.appendChild(rc.el('label', 'prep-adjust-label', 'How full is the open one (%)?'));
        pl.appendChild(pct);
      }
      var msg = rc.el('p', 'prep-warn'); msg.hidden = true;
      form.appendChild(msg);
      form.appendChild(btn('Save', 'prep-btn primary wide', function () {
        var n = rc.parseAmount(qty.value);
        if (!n || n.min == null) { msg.textContent = 'Check how many are left.'; msg.hidden = false; return; }
        var body = { item_id: it.item_id, quantity: n.min };
        if (pct && pct.value.trim() !== '') body.fill_percent = Number(pct.value);
        rc.apiFetch('/recipes/cooked/' + state.cooked_id + '/adjust', { method: 'POST', body: JSON.stringify(body) })
          .then(function (r) { it.after = r.after; save(); showReview(); })
          .catch(function (ex) { msg.textContent = ex.message; msg.hidden = false; });
      }));
      row.appendChild(form);
      card.appendChild(row);
    });
  }

  function describe(r) {
    if (r.status === 'ok') {
      var s;
      if (r.used_up) s = 'use it up';
      else if (r.packages != null) s = 'take ' + amt(r.packages) + ' of a package' + (r.measure ? ' (' + amt(r.measure, r.measure_unit) + ')' : '');
      else s = 'take ' + amt(r.removed);
      return s + (r.short ? ' \u2014 you had less than that' : '');
    }
    if (r.status === 'cant_compare') return 'can\u2019t work out how much from ' + (r.unit || 'a count') + ' \u2014 not changed; adjust it yourself in your items';
    if (r.status === 'no_amount') return 'no amount \u2014 nothing to take';
    if (r.status === 'not_found') return 'no longer in your items';
    return '';
  }

  function preview(uses) {
    if (!uses.length) { alert('Nothing is picked to take out of inventory.'); return; }
    var include = {};
    var track = {}; // item id -> "track this by percentage from now on"
    function load(inc) {
      var withInc = uses.map(function (u) { return Object.assign({}, u, { include: !!inc[u.ingredient_id + ':' + u.item_id], track_percent: !!track[u.item_id] }); });
      return rc.apiFetch('/recipes/' + recipe.id + '/cooked?dry=1&scale=' + factor, { method: 'POST', body: JSON.stringify({ uses: withInc }) })
        .then(function (r) { return { r: r, withInc: withInc }; });
    }
    function draw() {
      load(include).then(function (d) {
        frame('Take out of inventory', recipe.title, 100);
        var card = rc.el('div', 'prep-card');
        body.appendChild(card);
        var ul = rc.el('ul', 'prep-summary');
        d.r.results.forEach(function (r) {
          var li = rc.el('li');
          li.appendChild(rc.el('strong', null, (r.ingredient || '') + ' \u2192 ' + (r.item || '')));
          if (r.status === 'tiny') {
            var lab = rc.el('label', 'prep-note');
            var cb = rc.el('input'); cb.type = 'checkbox';
            cb.addEventListener('change', function () { include[r.ingredient_id + ':' + r.item_id] = cb.checked; draw(); });
            lab.appendChild(cb);
            lab.appendChild(document.createTextNode(' Only a little (' + (r.packages * 100 < 1 ? 'under 1' : Math.round(r.packages * 100)) + '% of a package). Take it off anyway?'));
            li.appendChild(lab);
          } else li.appendChild(rc.el('span', 'muted', ' \u2014 ' + describe(r)));
          // A measured item that is only counted: offer to track it by percent.
          if (r.status === 'ok' && r.sized && (r.tracking === 'count' || r.converted) && !r.used_up) {
            var tl = rc.el('label', 'prep-note');
            var tc = rc.el('input'); tc.type = 'checkbox'; tc.checked = !!track[r.item_id];
            tc.addEventListener('change', function () { track[r.item_id] = tc.checked; draw(); });
            tl.appendChild(tc);
            tl.appendChild(document.createTextNode(' Track \u201c' + r.item + '\u201d by percent from now on (it\u2019s only counted in packages)'));
            li.appendChild(tl);
          }
          ul.appendChild(li);
        });
        card.appendChild(ul);
        card.appendChild(btn('Confirm \u2014 update inventory', 'prep-btn primary wide', function () {
          rc.apiFetch('/recipes/' + recipe.id + '/cooked?scale=' + factor, { method: 'POST', body: JSON.stringify({ uses: d.withInc }) })
            .then(function (r) {
              state.cooked_id = r.cooked_id;
              // Keep what changed, for the "what's actually left?" step.
              var seen = {};
              state.cooked_items = [];
              r.results.forEach(function (x) { if (x.status === 'ok' && x.after) seen[x.item_id] = { item_id: x.item_id, item: x.item, item_unit: x.item_unit, after: x.after }; });
              Object.keys(seen).forEach(function (k) { state.cooked_items.push(seen[k]); });
              return saveSubs();
            })
            .then(function () { save(); showReview(); })
            .catch(function (ex) { alert(ex.message); });
        }));
        nav(btn('\u2190 Back', 'prep-btn ghost', showReview), null);
      }).catch(function (ex) { alert(ex.message); });
    }
    draw();
  }

  // "Used X instead" notes, for ingredients where something else was picked.
  function saveSubs() {
    var jobs = [];
    recipe.ingredients.forEach(function (g) {
      var p = state.ing[g.id];
      if (!p || p.skip || !p.noteSub) return;
      var names = usedInstead(g, p);
      if (!names.length) return;
      jobs.push(rc.apiFetch('/recipes/' + recipe.id + '/ingredients/' + g.id + '/sub', { method: 'POST', body: JSON.stringify({ note: names.join(', ') }) }));
    });
    return Promise.all(jobs);
  }

  // ---- entry ---------------------------------------------------------------------
  function open(r, f) {
    recipe = r; factor = f;
    shell();
    frame('Getting ready\u2026', recipe.title, 0);
    body.appendChild(rc.el('p', 'muted', 'Checking your inventory\u2026'));
    Promise.all([
      rc.apiFetch('/recipes/' + recipe.id + '/check?scale=' + factor),
      rc.apiFetch('/items'),
      rc.apiFetch('/locations').catch(function () { return []; }),
    ]).then(function (d) {
      rows = {};
      d[0].rows.forEach(function (x) { rows[x.id] = x; });
      stock = d[1].filter(function (it) { return it.status === 'active'; });
      locations = d[2];
      var saved = loadSaved();
      state = saved && saved.ing ? saved : { idx: 0, ing: {}, cooked_id: null };
      if (saved && saved.ing) {
        frame('Pick up where you left off?', recipe.title, null);
        body.appendChild(rc.el('p', null, 'You started prepping this before.'));
        body.appendChild(btn('Continue', 'prep-btn primary wide', function () { state.idx = Math.min(state.idx, recipe.ingredients.length - 1); showIngredient(); }));
        body.appendChild(btn('Start over', 'prep-btn ghost wide', function () { clearSaved(); state = { idx: 0, ing: {}, cooked_id: null }; showIngredient(); }));
      } else showIngredient();
    }).catch(function (ex) { close(); alert(ex.message); });
  }

  window.Prep = { open: open };
})();
