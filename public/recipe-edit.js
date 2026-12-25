(function () {
  var rc = window.rc;
  var id = new URLSearchParams(window.location.search).get('id');
  var rows = document.getElementById('ingRows');
  var origNotes = null; // the notes object as stored, and its text, so footnote marks survive an untouched edit
  var origNotesText = '';
  var extras = {}; // equipment, timing, nutrition, servings_basis from an import (the form doesn't show them)
  var UNITS = ['tsp', 'tbsp', 'cup', 'floz', 'pt', 'qt', 'gal', 'oz', 'lb', 'g', 'kg', 'ml', 'l',
    'clove', 'can', 'slice', 'stick', 'head', 'bunch', 'pinch', 'dash', 'piece'];

  // A one-line box that grows to fit what's typed, so long names wrap
  // instead of scrolling out of sight. Enter doesn't add a line.
  function grow(cls, ph, label) {
    var t = rc.el('textarea', cls);
    t.rows = 1;
    t.placeholder = ph;
    t.setAttribute('aria-label', label);
    t.autocomplete = 'off';
    t.fit = function () { t.style.height = 'auto'; t.style.height = t.scrollHeight + 2 + 'px'; };
    t.addEventListener('input', t.fit);
    t.addEventListener('keydown', function (e) { if (e.key === 'Enter') e.preventDefault(); });
    return t;
  }

  function input(cls, ph, label) {
    var i = rc.el('input', cls);
    i.type = 'text';
    i.placeholder = ph;
    i.setAttribute('aria-label', label);
    i.autocomplete = 'off';
    return i;
  }

  // One line per ingredient: amount, unit, name, and an optional prep note.
  // Amount takes "2", "1 1/2" or "4 to 6"; blank means "to taste". Anything
  // else a stored ingredient carries (brand, other sources, alternatives,
  // always-on-hand) is kept as it was, just not shown here.
  function addRow(g) {
    g = g || {};
    var row = rc.el('div', 'ing-simple');
    var amt = input('ing-amt', 'Amt', 'Amount');
    amt.setAttribute('inputmode', 'decimal');
    if (g.qty_min != null) amt.value = g.qty_max != null && g.qty_max !== g.qty_min ? rc.fmt(g.qty_min) + ' to ' + rc.fmt(g.qty_max) : rc.fmt(g.qty_min);
    var unit = input('ing-unit', 'Unit', 'Unit');
    unit.setAttribute('list', 'unitList');
    unit.value = g.unit || '';
    var name = grow('ing-name', 'Ingredient', 'Ingredient name');
    name.value = g.name || '';
    var del = rc.el('button', 'row-icon-btn', '\u2715');
    del.type = 'button';
    del.setAttribute('aria-label', 'Remove ingredient');
    del.addEventListener('click', function () { row.remove(); });
    var prep = grow('ing-prep', 'chopped, softened... (optional)', 'Preparation');
    prep.value = g.prep || '';
    row.appendChild(amt); row.appendChild(unit); row.appendChild(name); row.appendChild(del); row.appendChild(prep);
    row._keep = g;
    row._get = function () {
      var a = rc.parseAmount(amt.value);
      if (!a) throw new Error('Check the amount for "' + name.value.trim() + '".');
      return Object.assign({}, row._keep, {
        name: name.value.replace(/\s+/g, ' ').trim(), qty_min: a.min, qty_max: a.max, unit: unit.value.trim(), prep: prep.value.replace(/\s+/g, ' ').trim(),
      });
    };
    rows.appendChild(row);
    name.fit(); prep.fit(); // sized once the row is on the page
    return row;
  }

  var dl = rc.el('datalist');
  dl.id = 'unitList';
  UNITS.forEach(function (u) { var o = rc.el('option'); o.value = u; dl.appendChild(o); });
  document.body.appendChild(dl);

  document.getElementById('addIng').addEventListener('click', function () { addRow().querySelector('.ing-amt').focus(); });

  // The photo: shrunk here to about 1200px wide as a JPEG (a phone picture is
  // several MB), shown as a preview, and sent after the recipe is saved.
  var photoBlob = null;   // a newly chosen picture, not yet sent
  var photoGone = false;  // "Remove photo" pressed for the saved one
  var savedPhoto = null;  // url of the photo already saved with this recipe
  var preview = document.getElementById('photoPreview');
  var removeBtn = document.getElementById('photoRemove');
  function showPhoto() {
    var url = photoBlob ? URL.createObjectURL(photoBlob) : photoGone ? null : savedPhoto;
    preview.hidden = !url;
    if (url) preview.src = url;
    removeBtn.hidden = !url;
    document.querySelector('.photo-pick').firstChild.textContent = url ? 'Change photo' : 'Add a photo';
  }
  function shrink(file) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      var url = URL.createObjectURL(file);
      img.onload = function () {
        var scale = Math.min(1, 1200 / Math.max(img.naturalWidth, img.naturalHeight));
        var c = document.createElement('canvas');
        c.width = Math.round(img.naturalWidth * scale);
        c.height = Math.round(img.naturalHeight * scale);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        c.toBlob(function (b) { b ? resolve(b) : reject(new Error('Couldn\u2019t read that picture.')); }, 'image/jpeg', 0.82);
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('Couldn\u2019t read that picture.')); };
      img.src = url;
    });
  }
  document.getElementById('photoFile').addEventListener('change', function (e) {
    var f = e.target.files[0];
    if (!f) return;
    shrink(f).then(function (b) { photoBlob = b; photoGone = false; showPhoto(); })
      .catch(function (ex) { var err = document.getElementById('formErr'); err.textContent = ex.message; err.hidden = false; });
  });
  removeBtn.addEventListener('click', function () { photoBlob = null; photoGone = true; showPhoto(); });
  // After the recipe is saved: send, replace or remove the photo.
  function sendPhoto(recipeId) {
    var base = '/recipes/' + encodeURIComponent(recipeId) + '/image';
    if (photoBlob) return fetch('/api' + base, { method: 'PUT', headers: { 'Content-Type': 'image/jpeg' }, body: photoBlob })
      .then(function (res) { if (!res.ok) throw new Error('The recipe was saved, but the photo couldn\u2019t be.'); });
    if (photoGone) return rc.apiFetch(base, { method: 'DELETE' });
    return Promise.resolve();
  }

  // Fills the form from a recipe object (a saved one, or an imported JSON file).
  function load(r, imported) {
    document.getElementById('rTitle').value = r.title || '';
    document.getElementById('rServings').value = r.servings ? rc.fmt(r.servings) : '';
    document.getElementById('rSource').value = r.source || '';
    document.getElementById('rSteps').value = (r.steps || []).join('\n');
    var notes = r.notes || {};
    origNotes = notes;
    origNotesText = Object.keys(notes).map(function (k) { return notes[k]; }).join('\n');
    document.getElementById('rNotes').value = origNotesText;
    rows.textContent = '';
    (r.ingredients || []).forEach(function (g) {
      // Imports may give one "qty"; the form wants a range pair.
      if (g.qty_min == null && g.qty != null) g = Object.assign({}, g, { qty_min: g.qty, qty_max: g.qty });
      addRow(g);
    });
    if (imported) {
      extras = { equipment: r.equipment, timing: r.timing, nutrition: r.nutrition || r.nutrition_per_serving, servings_basis: r.servings_basis };
    }
  }

  function fill(r) {
    document.getElementById('pageTitle').textContent = 'Edit recipe';
    document.getElementById('backLink').href = 'recipe.html?id=' + r.id;
    load(r, false);
    if (r.has_image) { savedPhoto = '/api/recipes/' + r.id + '/image?v=' + encodeURIComponent(r.image_version || ''); showPhoto(); }
    document.getElementById('deleteBtn').hidden = false;
    document.getElementById('importBox').hidden = true;
    document.title = 'BackOfFridge - ' + r.title;
  }

  // Import: pasted recipe text (the usual case), or a saved recipe file in
  // our own format, which starts with "{".
  function importText(text) {
    var msg = document.getElementById('importMsg');
    text = String(text || '').trim();
    try {
      if (!text) throw new Error('paste a recipe first');
      var r;
      if (text.charAt(0) === '{') {
        r = JSON.parse(text);
        if (!r || !r.title || !Array.isArray(r.ingredients)) throw new Error('that file has no recipe in it');
        load(r, true);
      } else {
        r = window.recipeText.parse(text);
        if (!r.title) throw new Error('couldn\u2019t find a title');
        load({ title: r.title, servings: r.servings, source: r.source, steps: r.steps, ingredients: r.ingredients, equipment: r.equipment,
          notes: r.notes ? { notes: r.notes } : {} }, true);
      }
      var bits = [r.ingredients.length + ' ingredients'];
      if (r.steps && r.steps.length) bits.push(r.steps.length + ' steps');
      msg.textContent = 'Filled in \u201c' + r.title + '\u201d (' + bits.join(', ') + '). Please look it over, then save.' +
        (r.ingredients.length ? '' : ' No ingredients were found: is there an \u201cIngredients\u201d heading?');
    } catch (ex) { msg.textContent = 'Couldn\u2019t use that: ' + ex.message + '.'; }
    msg.hidden = false;
  }
  document.getElementById('importFile').addEventListener('change', function (e) {
    var f = e.target.files[0];
    if (!f) return;
    var rd = new FileReader();
    rd.onload = function () { importText(String(rd.result)); };
    rd.readAsText(f);
  });
  document.getElementById('importPasteBtn').addEventListener('click', function () {
    importText(document.getElementById('importText').value);
  });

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
      body = Object.assign({}, extras, {
        title: document.getElementById('rTitle').value.trim(),
        servings: sv.min,
        source: document.getElementById('rSource').value.trim(),
        steps: document.getElementById('rSteps').value.split('\n'),
        notes: origNotes && notesText === origNotesText ? origNotes : notesText ? { notes: notesText } : {},
        ingredients: Array.prototype.map.call(rows.children, function (r) { return r._get(); }),
      });
      Object.keys(body).forEach(function (k) { if (body[k] === undefined) delete body[k]; });
    } catch (ex) { err.textContent = ex.message; err.hidden = false; return; }
    var req = id
      ? rc.apiFetch('/recipes/' + encodeURIComponent(id), { method: 'PUT', body: JSON.stringify(body) })
      : rc.apiFetch('/recipes', { method: 'POST', body: JSON.stringify(body) });
    req.then(function (r) { return sendPhoto(r.id).then(function () { window.location.href = 'recipe.html?id=' + r.id; }); })
      .catch(function (ex) { err.textContent = ex.message; err.hidden = false; });
  });

  document.getElementById('deleteBtn').addEventListener('click', function () {
    if (!window.confirm('Delete this recipe?')) return;
    rc.apiFetch('/recipes/' + encodeURIComponent(id), { method: 'DELETE' })
      .then(function () { window.location.href = 'recipes.html'; })
      .catch(function (ex) { alert(ex.message); });
  });
})();
