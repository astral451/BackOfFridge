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
  var WHOLES = ['', '0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '12', '15', '16', '20', '24'];
  var FRACTIONS = [['', ''], ['0.125', '1/8'], ['0.25', '1/4'], ['0.3333333333', '1/3'], ['0.375', '3/8'], ['0.5', '1/2'],
    ['0.625', '5/8'], ['0.6666666667', '2/3'], ['0.75', '3/4'], ['0.875', '7/8']];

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

  // One amount: a whole-number list and a fraction list ("1" + "1/2"), with
  // "Other..." for anything else (2 1/2 is 2 + 1/2; 18 is typed).
  function amountPicker(label) {
    var box = rc.el('span', 'amt-pick');
    var whole = select('amt-whole', label + ' (whole)', WHOLES.map(function (w) { return [w, w === '' ? '—' : w]; }).concat([['other', 'Other…']]));
    var frac = select('amt-frac', label + ' (fraction)', FRACTIONS.map(function (f) { return [f[0], f[1] || '—']; }));
    var other = rc.el('input', 'amt-other');
    other.type = 'text';
    other.setAttribute('inputmode', 'decimal');
    other.setAttribute('aria-label', label + ' (typed)');
    other.placeholder = 'e.g. 18';
    other.hidden = true;
    whole.addEventListener('change', function () { other.hidden = whole.value !== 'other'; if (!other.hidden) other.focus(); });
    box.appendChild(whole); box.appendChild(frac); box.appendChild(other);
    box.get = function () {
      if (whole.value === 'other') {
        var n = rc.parseAmount(other.value);
        return n === null || n.min == null ? null : n.min;
      }
      var w = whole.value === '' ? 0 : parseFloat(whole.value);
      var f = frac.value === '' ? 0 : parseFloat(frac.value);
      return whole.value === '' && frac.value === '' ? undefined : w + f;
    };
    box.set = function (n) {
      if (n == null) return;
      var w = Math.floor(n + 1e-9);
      var f = n - w;
      var fm = FRACTIONS.filter(function (x) { return x[0] !== '' && Math.abs(parseFloat(x[0]) - f) < 0.02; })[0];
      if (f < 0.02 && WHOLES.indexOf(String(w)) !== -1) { whole.value = String(w); return; }
      if (fm && WHOLES.indexOf(String(w)) !== -1) { whole.value = String(w); frac.value = fm[0]; return; }
      whole.value = 'other'; other.hidden = false; other.value = rc.fmt(n);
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
    if (id) {
      rc.apiFetch('/recipes/' + encodeURIComponent(id)).then(fill).catch(function (err) { alert(err.message); });
    } else {
      for (var i = 0; i < 4; i++) addRow();
    }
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
