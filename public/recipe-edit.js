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

  // Inventory items a source can be (loaded once): [{ key, label }].
  var sourceItems = [];
  function itemKey(it) { return it.barcode ? it.barcode : 'name:' + String(it.name || '').trim().toLowerCase(); }
  function loadSourceItems() {
    return rc.apiFetch('/items?status=active').then(function (items) {
      var seen = {};
      sourceItems = [];
      items.forEach(function (it) {
        var k = itemKey(it);
        if (seen[k]) return;
        seen[k] = true;
        sourceItems.push({ key: k, label: it.name + (it.unit ? ' (' + it.unit + ')' : '') });
      });
      sourceItems.sort(function (a, b) { return a.label.toLowerCase() < b.label.toLowerCase() ? -1 : 1; });
    }).catch(function () {});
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
    row.appendChild(name);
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
      var pick = rc.el('select', 'src-item');
      pick.setAttribute('aria-label', 'Inventory item that can supply this');
      var none = rc.el('option', null, 'Pick an item\u2026');
      none.value = '';
      pick.appendChild(none);
      var found = false;
      sourceItems.forEach(function (it) {
        var o = rc.el('option', null, it.label);
        o.value = it.key;
        if (it.key === src.item_key) found = true;
        pick.appendChild(o);
      });
      if (src.item_key && !found) { // not in stock right now: keep it
        var keep = rc.el('option', null, src.item_key.replace(/^name:/, '') + ' (not in stock)');
        keep.value = src.item_key;
        pick.appendChild(keep);
      }
      pick.value = src.item_key || '';
      var per = rc.el('div', 'src-yield');
      per.appendChild(rc.el('span', 'muted', 'Each one gives'));
      var qty = amountPicker('Each one gives');
      var yunit = unitPicker();
      qty.set(src.per_qty);
      yunit.set(src.per_unit);
      per.appendChild(qty);
      per.appendChild(yunit);
      var hint = rc.el('div', 'equiv-hint', 'Leave blank for something measured, like a bottle. For lemons: 1 lemon gives 3 tbsp.');
      var del2 = rc.el('button', 'row-icon-btn', '\u2715');
      del2.type = 'button';
      del2.setAttribute('aria-label', 'Remove this source');
      del2.addEventListener('click', function () { r.remove(); });
      r._get = function () {
        var q = qty.get();
        var u = yunit.get();
        if (!pick.value) return null;
        if (q === null) throw new Error('Check what one ' + pick.options[pick.selectedIndex].text + ' gives.');
        return { item_key: pick.value, per_qty: q === undefined ? null : q, per_unit: q === undefined ? null : u };
      };
      var head = rc.el('div', 'src-edit-head');
      head.appendChild(pick);
      head.appendChild(del2);
      r.appendChild(head);
      r.appendChild(per);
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
    loadSourceItems().then(function () {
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
