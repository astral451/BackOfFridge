(function () {
  var rc = window.rc;
  var id = new URLSearchParams(window.location.search).get('id');
  var rows = document.getElementById('ingRows');
  var origNotes = null; // the notes object as stored, and its text, so footnote marks survive an untouched edit
  var origNotesText = '';
  var UNITS = ['tsp', 'tbsp', 'cup', 'oz', 'lb', 'g', 'kg', 'ml', 'l', 'fl oz', 'pt', 'qt', 'gal', 'clove', 'can', 'slice', 'head'];

  var dl = rc.el('datalist');
  dl.id = 'ingUnits';
  UNITS.forEach(function (u) { var o = rc.el('option'); o.value = u; dl.appendChild(o); });
  document.body.appendChild(dl);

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
    var amt = input('ing-amt', 'Amount', 'Amount', 'decimal');
    amt.value = g.qty_min == null ? '' : g.qty_max != null && g.qty_max !== g.qty_min ? rc.fmt(g.qty_min) + '-' + rc.fmt(g.qty_max) : rc.fmt(g.qty_min);
    var unit = input('ing-unit', 'Unit', 'Unit');
    unit.setAttribute('list', 'ingUnits');
    unit.value = g.unit || '';
    var prep = input('ing-prep', 'chopped, softened...', 'Preparation');
    prep.value = g.prep || '';
    var alt = input('ing-alt', 'or: white wine, water', 'Alternatives, comma separated');
    alt.value = (g.alternatives || []).join(', ');
    var always = rc.el('label', 'ing-always');
    var cb = rc.el('input');
    cb.type = 'checkbox';
    cb.checked = !!g.always_have;
    always.appendChild(cb);
    always.appendChild(document.createTextNode(' always on hand (tap water)'));
    var del = rc.el('button', 'row-icon-btn', '✕');
    del.type = 'button';
    del.setAttribute('aria-label', 'Remove ingredient');
    del.addEventListener('click', function () { row.remove(); });
    var top = rc.el('div', 'ing-top');
    [amt, unit].forEach(function (x) { top.appendChild(x); });
    top.appendChild(del);
    row.appendChild(name);
    row.appendChild(top);
    row.appendChild(prep);
    row.appendChild(alt);
    row.appendChild(always);
    row._keep = { raw: g.raw, note_ref: g.note_ref, scales_with: g.scales_with, item_key: g.item_key, density: g.density };
    row._get = function () {
      var a = rc.parseAmount(amt.value);
      if (!a) throw new Error('Check the amount for "' + name.value.trim() + '".');
      var out = Object.assign({}, row._keep, {
        name: name.value.trim(), qty_min: a.min, qty_max: a.max, unit: unit.value.trim(),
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
