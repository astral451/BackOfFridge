(function () {
  var rc = window.rc;
  var id = new URLSearchParams(window.location.search).get('id');
  var rows = document.getElementById('ingRows');
  var origNotes = null; // the notes object as stored, and its text, so footnote marks survive an untouched edit
  var origNotesText = '';
  // Common choices for the pick-lists. [value stored, label shown].
  var UNIT_CHOICES = [
    ['', '(no unit)'], ['tsp', 'teaspoon'], ['tbsp', 'tablespoon'], ['cup', 'cup'], ['floz', 'fluid ounce'],
    ['pt', 'pint'], ['qt', 'quart'], ['gal', 'gallon'], ['oz', 'ounce (oz)'], ['lb', 'pound (lb)'],
    ['g', 'gram'], ['kg', 'kilogram'], ['ml', 'milliliter'], ['l', 'liter'],
    ['clove', 'clove'], ['can', 'can'], ['slice', 'slice'], ['stick', 'stick'], ['head', 'head'],
    ['bunch', 'bunch'], ['pinch', 'pinch'], ['dash', 'dash'], ['piece', 'piece']
  ];
  // One list of the amounts recipes use most; "Other..." types the rest.
  var AMOUNTS = [['', '\u2014'], ['0.125', '1/8'], ['0.25', '1/4'], ['0.3333333333', '1/3'], ['0.5', '1/2'],
    ['0.6666666667', '2/3'], ['0.75', '3/4'], ['1', '1'], ['1.25', '1 1/4'], ['1.3333333333', '1 1/3'], ['1.5', '1 1/2'],
    ['1.75', '1 3/4'], ['2', '2'], ['2.5', '2 1/2'], ['3', '3'], ['4', '4'], ['5', '5'], ['6', '6'], ['8', '8'], ['10', '10'],
    ['12', '12'], ['other', 'Other\u2026']];

  function select(cls, label, options) {
    var sel = rc.el('select', cls);
    sel.setAttribute('aria-label', label);
    options.forEach(function (o) {
      var op = rc.el('option', null, o[1]);
      op.value = o[0];
      sel.appendChild(op);
    });
    return sel;
  }

  function amountPicker(label) {
    var box = rc.el('span', 'amt-pick');
    var sel = select('amt-whole', label, AMOUNTS);
    var other = rc.el('input', 'amt-other');
    other.type = 'text';
    other.setAttribute('inputmode', 'decimal');
    other.setAttribute('aria-label', label + ' (typed)');
    other.placeholder = 'e.g. 18';
    other.hidden = true;
    sel.addEventListener('change', function () { other.hidden = sel.value !== 'other'; if (!other.hidden) other.focus(); });
    box.appendChild(sel); box.appendChild(other);
    // number, undefined (left blank: to taste) or null (typed something unreadable)
    box.get = function () {
      if (sel.value === '') return undefined;
      if (sel.value === 'other') {
        var n = rc.parseAmount(other.value);
        return n === null || n.min == null ? null : n.min;
      }
      return parseFloat(sel.value);
    };
    box.set = function (n) {
      if (n == null) return;
      var hit = AMOUNTS.filter(function (x) { return x[0] !== '' && x[0] !== 'other' && Math.abs(parseFloat(x[0]) - n) < 0.002; })[0];
      if (hit) { sel.value = hit[0]; return; }
      sel.value = 'other'; other.hidden = false; other.value = rc.fmt(n);
    };
    return box;
  }

  // The unit: a pick-list, with "Other..." for a word that isn't in it.
  function unitPicker() {
    var wrap = rc.el('span', 'unit-pick');
    var sel = select('ing-unit', 'Unit', UNIT_CHOICES.concat([['other', 'Other…']]));
    var other = rc.el('input', 'unit-other');
    other.type = 'text';
    other.placeholder = 'unit';
    other.setAttribute('aria-label', 'Unit (typed)');
    other.hidden = true;
    sel.addEventListener('change', function () { other.hidden = sel.value !== 'other'; if (!other.hidden) other.focus(); });
    wrap.appendChild(sel); wrap.appendChild(other);
    wrap.get = function () { return sel.value === 'other' ? other.value.trim() : sel.value; };
    wrap.set = function (u) {
      u = u || '';
      if (UNIT_CHOICES.some(function (c) { return c[0] === u; })) { sel.value = u; return; }
      sel.value = 'other'; other.hidden = false; other.value = u;
    };
    return wrap;
  }

  // Everything this household has bought, for the name type-ahead and the
  // "other things that can supply this" lists: [{ key, name, label, active }].
  var products = [];
  var sourceItems = []; // the ones in stock now
  function itemKey(it) { return it.barcode ? it.barcode : 'name:' + String(it.name || '').trim().toLowerCase(); }
  function loadProducts() {
    return rc.apiFetch('/items').then(function (items) {
      var byKey = {};
      items.forEach(function (it) {
        var k = itemKey(it);
        var p = byKey[k] || (byKey[k] = { key: k, name: it.name, label: it.name + (it.unit ? ' (' + it.unit + ')' : ''), active: false });
        if (it.status === 'active') p.active = true;
      });
      products = Object.keys(byKey).map(function (k) { return byKey[k]; })
        .sort(function (a, b) { return a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1; });
      sourceItems = products.filter(function (p) { return p.active; });
    }).catch(function () {});
  }

  // Type-ahead for the ingredient name: things bought before, plus the typed
  // text as "any brand". Picking a product pins the ingredient to it.
  function matchProducts(text, list, max) {
    var words = text.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    return (list || products).filter(function (p) {
      var pw = p.name.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
      return words.every(function (w) { return pw.some(function (x) { return x.indexOf(w) === 0; }); });
    }).sort(function (a, b) {
      // In stock first; things used up only after (or alone, when none match in stock).
      var aa = a.name.toLowerCase().indexOf(words[0]) === 0 ? 0 : 1;
      var bb = b.name.toLowerCase().indexOf(words[0]) === 0 ? 0 : 1;
      return (b.active - a.active) || aa - bb;
    }).slice(0, max || 6);
  }

  function input(cls, ph, label, type) {
    var i = rc.el('input', cls);
    i.type = 'text';
    i.placeholder = ph;
    i.setAttribute('aria-label', label);
    i.autocomplete = 'off';
    if (type) i.setAttribute('inputmode', type);
    return i;
  }

  function addRow(g) {
    g = g || {};
    var row = rc.el('div', 'ing-row');
    var name = input('ing-name', 'Ingredient', 'Ingredient name');
    name.value = g.name || '';
    var brand = g.brand_only && g.item_key ? { key: g.item_key, name: g.name } : null; // "this brand only"
    var nameWrap = rc.el('div', 'name-wrap');
    var pickList = rc.el('ul', 'pick-list');
    pickList.hidden = true;
    var chip = rc.el('div', 'brand-chip');
    function showChip() {
      chip.textContent = '';
      chip.hidden = !brand;
      if (!brand) return;
      chip.appendChild(rc.el('span', null, 'This brand only: ' + brand.name + ' '));
      var x = rc.el('button', 'small', 'any brand');
      x.type = 'button';
      x.addEventListener('click', function () { brand = null; showChip(); });
      chip.appendChild(x);
    }
    function hidePicks() { pickList.hidden = true; pickList.textContent = ''; }
    function showPicks() {
      var text = name.value.trim();
      pickList.textContent = '';
      if (!text) { pickList.hidden = true; return; }
      var any = rc.el('li', 'pick any');
      any.appendChild(rc.el('strong', null, 'Use \u201c' + text + '\u201d'));
      any.appendChild(rc.el('span', 'muted', ' \u2014 any brand will do'));
      any.addEventListener('pointerdown', function (e) { e.preventDefault(); brand = null; showChip(); hidePicks(); });
      pickList.appendChild(any);
      matchProducts(text).forEach(function (p) {
        var li = rc.el('li', 'pick');
        li.appendChild(rc.el('strong', null, p.name));
        li.appendChild(rc.el('span', 'muted', ' \u2014 this brand only' + (p.active ? '' : ' (not in stock)')));
        li.addEventListener('pointerdown', function (e) {
          e.preventDefault();
          name.value = p.name;
          brand = { key: p.key, name: p.name };
          showChip();
          hidePicks();
        });
        pickList.appendChild(li);
      });
      pickList.hidden = false;
    }
    name.addEventListener('input', function () {
      if (brand && name.value.trim() !== brand.name) { brand = null; showChip(); }
      showPicks();
    });
    name.addEventListener('focus', function () { if (name.value.trim() && !brand) showPicks(); });
    name.addEventListener('blur', function () { setTimeout(hidePicks, 150); });
    nameWrap.appendChild(name);
    nameWrap.appendChild(pickList);
    showChip();
    var amt = amountPicker('Amount');
    var amtMax = amountPicker('Up to');
    var rangeBtn = rc.el('button', 'small range-btn', '+ range');
    rangeBtn.type = 'button';
    var rangeBox = rc.el('span', 'range-box', 'to ');
    rangeBox.appendChild(amtMax);
    rangeBox.hidden = true;
    rangeBtn.addEventListener('click', function () { rangeBox.hidden = !rangeBox.hidden; rangeBtn.textContent = rangeBox.hidden ? '+ range' : '\u2212 range'; });
    var unit = unitPicker();
    amt.set(g.qty_min);
    if (g.qty_max != null && g.qty_max !== g.qty_min) { amtMax.set(g.qty_max); rangeBox.hidden = false; rangeBtn.textContent = '\u2212 range'; }
    unit.set(g.unit);
    var prep = input('ing-prep', 'chopped, softened...', 'Preparation');
    prep.value = g.prep || '';
    var alt = input('ing-alt', 'or: white wine, water', 'Alternatives, comma separated');
    alt.value = (g.alternatives || []).join(', ');
    var always = rc.el('label', 'ing-always');
    var cb = rc.el('input');
    cb.type = 'checkbox';
    cb.checked = !!g.always_have;
    always.appendChild(cb);
    always.appendChild(document.createTextNode(' always on hand'));
    var del = rc.el('button', 'row-icon-btn', '✕');
    del.type = 'button';
    del.setAttribute('aria-label', 'Remove ingredient');
    del.addEventListener('click', function () { row.remove(); });
    var top = rc.el('div', 'ing-top');
    top.appendChild(amt);
    top.appendChild(rangeBtn);
    top.appendChild(unit);
    top.appendChild(del);
    row.appendChild(nameWrap);
    row.appendChild(chip);
    row.appendChild(top);
    row.appendChild(rangeBox);
    row.appendChild(prep);
    row.appendChild(alt);
    row.appendChild(always);
    // Other things that can supply this ingredient (lemons for lemon juice).
    var srcWrap = rc.el('div', 'src-edit');
    var srcRows = rc.el('div', 'src-rows');
    var addSrc = rc.el('button', 'small', '+ another thing that can supply this');
    addSrc.type = 'button';
    function addSource(src) {
      src = src || {};
      var r = rc.el('div', 'src-edit-row');

      // Search your items (a long list): type "prairie" to find it.
      var chosen = src.item_key ? { key: src.item_key, name: src.item_key.replace(/^name:/, '') } : null;
      var known = sourceItems.concat(products).filter(function (p) { return p.key === src.item_key; })[0];
      if (known) chosen = { key: known.key, name: known.name };
      var wrap = rc.el('div', 'name-wrap');
      var search = input('src-search', 'Search your items\u2026', 'Search for an item that can supply this', null);
      search.value = chosen ? chosen.name : '';
      var list = rc.el('ul', 'pick-list');
      list.hidden = true;
      function hideList() { list.hidden = true; list.textContent = ''; }
      function showList() {
        var text = search.value.trim();
        list.textContent = '';
        var hits = text ? matchProducts(text, products, 8) : sourceItems.slice(0, 8);
        if (!hits.length) {
          list.appendChild(rc.el('li', 'pick muted', text ? 'Nothing you\u2019ve bought matches \u201c' + text + '\u201d' : 'Nothing in stock'));
        }
        hits.forEach(function (p) {
          var li = rc.el('li', 'pick');
          li.appendChild(rc.el('strong', null, p.name));
          if (!p.active) li.appendChild(rc.el('span', 'muted', ' \u2014 not in stock'));
          li.addEventListener('pointerdown', function (e) {
            e.preventDefault();
            chosen = { key: p.key, name: p.name };
            search.value = p.name;
            hideList();
          });
          list.appendChild(li);
        });
        list.hidden = false;
      }
      search.addEventListener('input', function () {
        if (chosen && search.value.trim() !== chosen.name) chosen = null;
        showList();
      });
      search.addEventListener('focus', function () { if (!chosen) showList(); });
      search.addEventListener('blur', function () { setTimeout(hideList, 150); });
      wrap.appendChild(search);
      wrap.appendChild(list);

      // "3 clove = 3 clove" to start: the ingredient's own amount and unit
      // are carried over to both sides, and you change what differs (1 clove
      // = 1 tsp of minced garlic; 3 tbsp = 1 lemon).
      var fromQty = amountPicker('Recipe amount');
      var fromUnit = unitPicker();
      var toQty = amountPicker('This item\u2019s amount');
      var toUnit = unitPicker();
      if (src.from_qty) {
        fromQty.set(src.from_qty); fromUnit.set(src.from_unit); toQty.set(src.to_qty); toUnit.set(src.to_unit);
      } else {
        var q0 = amt.get();
        if (q0 != null) { fromQty.set(q0); toQty.set(q0); }
        fromUnit.set(unit.get()); toUnit.set(unit.get());
      }
      var conv = rc.el('div', 'src-conv');
      var left = rc.el('div', 'src-side');
      left.appendChild(rc.el('span', 'muted', 'In this recipe'));
      left.appendChild(fromQty); left.appendChild(fromUnit);
      var right = rc.el('div', 'src-side');
      right.appendChild(rc.el('span', 'muted', 'equals, of this item'));
      right.appendChild(toQty); right.appendChild(toUnit);
      conv.appendChild(left); conv.appendChild(right);
      var hint = rc.el('div', 'equiv-hint', 'Starts the same on both sides. Change it where they differ: 1 clove = 1 tsp for minced garlic in a jar; 3 tbsp = 1 lemon (leave the unit empty for a counted item).');
      var del2 = rc.el('button', 'row-icon-btn', '\u2715');
      del2.type = 'button';
      del2.setAttribute('aria-label', 'Remove this source');
      del2.addEventListener('click', function () { r.remove(); });
      r._get = function () {
        if (!chosen) return null;
        var a = fromQty.get();
        var b = toQty.get();
        if (a === null || b === null || (a === undefined) !== (b === undefined)) throw new Error('Check the conversion for ' + chosen.name + '.');
        return a === undefined
          ? { item_key: chosen.key, from_qty: null, from_unit: '', to_qty: null, to_unit: '' }
          : { item_key: chosen.key, from_qty: a, from_unit: fromUnit.get(), to_qty: b, to_unit: toUnit.get() };
      };
      var head = rc.el('div', 'src-edit-head');
      head.appendChild(wrap);
      head.appendChild(del2);
      r.appendChild(head);
      r.appendChild(conv);
      r.appendChild(hint);
      srcRows.appendChild(r);
    }
    addSrc.addEventListener('click', function () { addSource(); });
    srcWrap.appendChild(srcRows);
    srcWrap.appendChild(addSrc);
    row.appendChild(srcWrap);
    (g.sources || []).forEach(addSource);
    row._keep = { raw: g.raw, note_ref: g.note_ref, scales_with: g.scales_with, item_key: g.item_key, density: g.density };
    row._get = function () {
      var lo = amt.get();
      var hi = rangeBox.hidden ? undefined : amtMax.get();
      if (lo === null || hi === null || (hi !== undefined && lo !== undefined && hi < lo)) throw new Error('Check the amount for "' + name.value.trim() + '".');
      if (lo === undefined) lo = null; // left blank: to taste
      var out = Object.assign({}, row._keep, {
        name: name.value.trim(), qty_min: lo, qty_max: hi === undefined || hi === null ? lo : hi, unit: unit.get(),
        prep: prep.value.trim(), always_have: cb.checked,
        item_key: brand ? brand.key : row._keep.item_key, brand_only: !!brand,
        alternatives: alt.value.split(',').map(function (s) { return s.trim(); }).filter(Boolean),
        sources: Array.prototype.map.call(srcRows.children, function (r) { return r._get(); }).filter(Boolean),
      });
      return out;
    };
    rows.appendChild(row);
    return row;
  }

  document.getElementById('addIng').addEventListener('click', function () { addRow().querySelector('.ing-name').focus(); });

  function fill(r) {
    document.getElementById('pageTitle').textContent = 'Edit recipe';
    document.getElementById('backLink').href = 'recipe.html?id=' + r.id;
    document.getElementById('rTitle').value = r.title;
    document.getElementById('rServings').value = r.servings ? rc.fmt(r.servings) : '';
    document.getElementById('rSource').value = r.source || '';
    document.getElementById('rSteps').value = (r.steps || []).join('\n');
    var notes = r.notes || {};
    origNotes = notes;
    origNotesText = Object.keys(notes).map(function (k) { return notes[k]; }).join('\n');
    document.getElementById('rNotes').value = origNotesText;
    r.ingredients.forEach(addRow);
    document.getElementById('deleteBtn').hidden = false;
    document.title = 'BackOfFridge - ' + r.title;
  }

  rc.start(function () {
    loadProducts().then(function () {
      if (id) {
        rc.apiFetch('/recipes/' + encodeURIComponent(id)).then(fill).catch(function (err) { alert(err.message); });
      } else {
        for (var i = 0; i < 4; i++) addRow();
      }
    });
  });

  document.getElementById('recipeForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var err = document.getElementById('formErr');
    err.hidden = true;
    var body;
    try {
      var sv = rc.parseAmount(document.getElementById('rServings').value);
      if (!sv) throw new Error('Check servings.');
      var notesText = document.getElementById('rNotes').value.trim();
      body = {
        title: document.getElementById('rTitle').value.trim(),
        servings: sv.min,
        source: document.getElementById('rSource').value.trim(),
        steps: document.getElementById('rSteps').value.split('\n'),
        notes: origNotes && notesText === origNotesText ? origNotes : notesText ? { notes: notesText } : {},
        ingredients: Array.prototype.map.call(rows.children, function (r) { return r._get(); }),
      };
    } catch (ex) { err.textContent = ex.message; err.hidden = false; return; }
    var req = id
      ? rc.apiFetch('/recipes/' + encodeURIComponent(id), { method: 'PUT', body: JSON.stringify(body) })
      : rc.apiFetch('/recipes', { method: 'POST', body: JSON.stringify(body) });
    req.then(function (r) { window.location.href = 'recipe.html?id=' + r.id; })
      .catch(function (ex) { err.textContent = ex.message; err.hidden = false; });
  });

  document.getElementById('deleteBtn').addEventListener('click', function () {
    if (!window.confirm('Delete this recipe?')) return;
    rc.apiFetch('/recipes/' + encodeURIComponent(id), { method: 'DELETE' })
      .then(function () { window.location.href = 'recipes.html'; })
      .catch(function (ex) { alert(ex.message); });
  });
})();
