// The cooking screen: big type, ingredients and steps that tick off, step
// timers, keep-awake, and "Cooked it" (a review of what comes off inventory,
// then the deduction, then a one-tap undo). Entry is recipe-edit.html, the
// full view and inventory check is recipe.html; same ?id= and ?scale=.
(function () {
  var rc = window.rc;
  var params = new URLSearchParams(window.location.search);
  var id = params.get('id');
  var factor = parseFloat(params.get('scale')) > 0 ? parseFloat(params.get('scale')) : 1;
  var recipe = null;
  var checked = null;
  var plan = null;
  var lastEvent = null; // the "cooked" event, for undo

  // --- Remembered between reloads (all optional: private windows throw) ---------

  function store(key, value) {
    try {
      if (value === undefined) return JSON.parse(localStorage.getItem(key) || 'null');
      if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(value));
    } catch (e) {}
    return null;
  }
  function progressKey() { return 'bof.prep.' + id + '.' + factor; }
  function usingKey() { return 'bof.using.' + id + '.' + factor; }
  function progress() {
    var p = store(progressKey());
    if (!p) p = { ing: {}, step: {} };
    return p;
  }

  function plural(n, w) { return n + ' ' + w + (n === 1 ? '' : 's'); }

  // --- Page ----------------------------------------------------------------------

  var STATUS_CLASS = { have: 'ok', always: 'ok', to_taste: 'ok', short: 'warn', cant_compare: 'warn', missing: 'bad' };
  var STATUS_TEXT = { short: 'not enough', cant_compare: 'check by eye', missing: 'none in inventory' };

  function render() {
    document.getElementById('pTitle').textContent = recipe.title;
    document.title = 'BackOfFridge - ' + recipe.title;
    document.getElementById('backLink').href = 'recipe.html?id=' + recipe.id + '&scale=' + factor;
    var meta = [];
    if (recipe.servings) meta.push('serves ' + rc.fmt(recipe.servings) + (factor !== 1 ? ' (scaled ×' + rc.fmt(factor) + ')' : ''));
    if (recipe.servings_basis) meta.push(recipe.servings_basis);
    document.getElementById('pMeta').textContent = meta.join(' · ');
    document.getElementById('servingsBox').value = recipe.servings ? rc.fmt(recipe.servings) : '';
    Array.prototype.forEach.call(document.querySelectorAll('[data-scale]'), function (b) {
      b.classList.toggle('active', parseFloat(b.getAttribute('data-scale')) === factor);
    });

    var prog = progress();
    var rows = {};
    if (checked) checked.rows.forEach(function (r) { rows[r.id] = r; });

    var ul = document.getElementById('pIngList');
    ul.textContent = '';
    recipe.ingredients.forEach(function (g) {
      var li = tickItem(!!prog.ing[g.id], function (on) {
        var p = progress();
        if (on) p.ing[g.id] = true; else delete p.ing[g.id];
        store(progressKey(), p);
      });
      var body = li.querySelector('.tick-body');
      body.appendChild(rc.el('span', 'ing-qty', g.display));
      body.appendChild(rc.el('span', null, ' ' + g.name + (g.prep ? ', ' + g.prep : '')));
      var row = rows[g.id];
      if (row && STATUS_TEXT[row.status]) {
        body.appendChild(rc.el('span', 'prep-flag ' + STATUS_CLASS[row.status], STATUS_TEXT[row.status]));
      }
      if (g.check_notes) body.appendChild(rc.el('div', 'ing-note', 'Doesn’t scale evenly — check the notes.'));
      ul.appendChild(li);
    });

    var ol = document.getElementById('pStepList');
    ol.textContent = '';
    (recipe.steps || []).forEach(function (s, i) {
      var li = tickItem(!!prog.step[i], function (on) {
        var p = progress();
        if (on) p.step[i] = true; else delete p.step[i];
        store(progressKey(), p);
      });
      stepText(li.querySelector('.tick-body'), s);
      ol.appendChild(li);
    });

    document.getElementById('pEquipBox').hidden = !(recipe.equipment && recipe.equipment.length);
    document.getElementById('pEquip').textContent = (recipe.equipment || []).join(', ');
    var notes = recipe.notes || {};
    var keys = Object.keys(notes);
    document.getElementById('pNotesBox').hidden = !keys.length;
    var nb = document.getElementById('pNotes');
    nb.textContent = '';
    keys.forEach(function (k) { nb.appendChild(rc.el('p', null, (k && k !== 'notes' && k !== 'nutrition_basis' ? k + ' ' : '') + notes[k])); });

    var sum = document.getElementById('pSummary');
    if (checked) {
      var s = checked.summary;
      var bits = [];
      if (s.missing) bits.push(plural(s.missing, 'ingredient') + ' missing');
      if (s.short) bits.push(s.short + ' short');
      if (s.cant_compare) bits.push(s.cant_compare + ' to check by eye');
      if (s.expired) bits.push(s.expired + ' expired');
      sum.textContent = bits.length ? bits.join(' · ') : 'Everything’s in the house';
      sum.hidden = false;
    }
  }

  // A big tap target with a box: tapping anywhere on the row ticks it.
  function tickItem(on, onChange) {
    var li = rc.el('li', 'tick' + (on ? ' done' : ''));
    li.setAttribute('role', 'checkbox');
    li.setAttribute('aria-checked', on ? 'true' : 'false');
    li.tabIndex = 0;
    li.appendChild(rc.el('span', 'tick-box', on ? '✓' : ''));
    li.appendChild(rc.el('div', 'tick-body'));
    function toggle(e) {
      if (e.target.closest && e.target.closest('.timer-chip')) return; // a timer, not a tick
      on = !on;
      li.classList.toggle('done', on);
      li.setAttribute('aria-checked', on ? 'true' : 'false');
      li.querySelector('.tick-box').textContent = on ? '✓' : '';
      onChange(on);
    }
    li.addEventListener('click', toggle);
    li.addEventListener('keydown', function (e) {
      if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); toggle(e); }
    });
    return li;
  }

  // --- Step timers ---------------------------------------------------------------

  // "25 minutes", "1 1/2 hours", "10-15 min", "30 seconds" become a button that
  // starts a countdown (the longer end of a range).
  var TIME_RE = /(\d+(?:\.\d+)?)(?:\s*(?:-|–|to)\s*(\d+(?:\.\d+)?))?\s*(hours?|hrs?|minutes?|mins?|seconds?|secs?)\b/gi;

  function stepText(into, text) {
    var last = 0;
    var m;
    TIME_RE.lastIndex = 0;
    while ((m = TIME_RE.exec(text))) {
      if (m.index > last) into.appendChild(document.createTextNode(text.slice(last, m.index)));
      var n = parseFloat(m[2] || m[1]);
      var unit = m[3].toLowerCase();
      var secs = n * (/^h/.test(unit) ? 3600 : /^m/.test(unit) ? 60 : 1);
      var chip = rc.el('button', 'timer-chip', '⏱ ' + m[0]);
      chip.type = 'button';
      chip.setAttribute('aria-label', 'Start a ' + m[0] + ' timer');
      chip.addEventListener('click', makeStarter(m[0], secs));
      into.appendChild(chip);
      last = m.index + m[0].length;
    }
    if (last < text.length) into.appendChild(document.createTextNode(text.slice(last)));
  }
  function makeStarter(label, secs) { return function () { startTimer(label, secs); }; }

  var timers = []; // { key, label, endsAt, rang }
  var tick = null;

  function timersKey() { return 'bof.timers.' + id; }
  function saveTimers() { store(timersKey(), timers.length ? timers.map(function (t) { return { key: t.key, label: t.label, endsAt: t.endsAt }; }) : null); }

  function startTimer(label, secs) {
    timers.push({ key: Date.now() + '-' + Math.random(), label: label, endsAt: Date.now() + secs * 1000, rang: false });
    saveTimers();
    unlockAudio();
    ensureTick();
    drawTimers();
  }

  function ensureTick() {
    if (!tick) tick = setInterval(drawTimers, 500);
  }

  function clock(ms) {
    var s = Math.max(0, Math.ceil(ms / 1000));
    var h = Math.floor(s / 3600);
    var m = Math.floor((s % 3600) / 60);
    var ss = s % 60;
    return (h ? h + ':' + (m < 10 ? '0' : '') : '') + m + ':' + (ss < 10 ? '0' : '') + ss;
  }

  function drawTimers() {
    var box = document.getElementById('timers');
    var now = Date.now();
    timers.forEach(function (t) {
      if (!t.rang && t.endsAt <= now) { t.rang = true; ring(); }
    });
    box.textContent = '';
    var soonest = null;
    timers.forEach(function (t) {
      var left = t.endsAt - now;
      var over = left <= 0;
      var row = rc.el('div', 'prep-timer' + (over ? ' over' : ''));
      row.appendChild(rc.el('span', 'pt-label', t.label));
      row.appendChild(rc.el('b', 'pt-time', over ? 'Time’s up' : clock(left)));
      var x = rc.el('button', 'pt-x', over ? 'Dismiss' : 'Cancel');
      x.type = 'button';
      x.addEventListener('click', function () {
        timers = timers.filter(function (o) { return o !== t; });
        saveTimers();
        drawTimers();
      });
      row.appendChild(x);
      box.appendChild(row);
      if (!over && (soonest == null || left < soonest)) soonest = left;
    });
    if (!timers.length && tick) { clearInterval(tick); tick = null; }
    document.title = (soonest != null ? clock(soonest) + ' — ' : '') + (recipe ? 'BackOfFridge - ' + recipe.title : 'BackOfFridge');
  }

  var audio = null;
  // iOS only plays sound started by a tap, so the first timer start unlocks it.
  function unlockAudio() {
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!audio && AC) audio = new AC();
      if (audio && audio.state === 'suspended') audio.resume();
    } catch (e) {}
  }
  function ring() {
    try { if (navigator.vibrate) navigator.vibrate([300, 150, 300, 150, 300]); } catch (e) {}
    try {
      if (!audio) return;
      for (var i = 0; i < 3; i++) {
        var o = audio.createOscillator();
        var g = audio.createGain();
        o.frequency.value = 880;
        o.connect(g);
        g.connect(audio.destination);
        var t0 = audio.currentTime + i * 0.35;
        g.gain.setValueAtTime(0.3, t0);
        g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.28);
        o.start(t0);
        o.stop(t0 + 0.3);
      }
    } catch (e) {}
  }

  // --- Keep the screen awake -----------------------------------------------------

  var wake = null;
  var wantAwake = true;
  var awakeBtn = document.getElementById('awakeBtn');

  function showAwake() {
    var on = !!wake;
    awakeBtn.textContent = on ? 'Screen stays on ✓' : 'Keep screen on';
    awakeBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
    awakeBtn.classList.toggle('active', on);
  }
  function holdAwake() {
    if (!wantAwake || wake || !navigator.wakeLock || document.visibilityState !== 'visible') return;
    navigator.wakeLock.request('screen').then(function (lock) {
      wake = lock;
      lock.addEventListener('release', function () { wake = null; showAwake(); });
      showAwake();
    }).catch(function () { wake = null; showAwake(); });
  }
  if (!navigator.wakeLock) {
    awakeBtn.hidden = true;
  } else {
    awakeBtn.addEventListener('click', function () {
      if (wake) { wantAwake = false; wake.release(); } else { wantAwake = true; holdAwake(); }
    });
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') holdAwake();
    });
  }

  // --- Cooked it: review, then deduct --------------------------------------------

  function round(n, places) { var f = Math.pow(10, places); return Math.round(n * f) / f; }
  function num(n) { return rc.fmt(round(n, 2)); }
  // "2 × 5 lb" for a sized package, "3 lemons" for a plain count.
  function qtyUnit(n, unit) { return num(n) + (unit ? (/^\d/.test(unit) ? ' \u00d7 ' : ' ') + unit : ''); }

  // The client's copy of cooking.after(): where an item ends up. Lines the
  // server drew up are recomputed here as the user changes the amounts.
  function held(l) {
    if (l.tracking_mode === 'fill_level' && l.fill_percent != null && l.quantity >= 1) return (l.quantity - 1) + l.fill_percent / 100;
    return l.quantity;
  }
  function afterText(l, deduct) {
    var left = held(l) - deduct;
    if (left <= 1e-9) return 'used up';
    if (l.tracking_mode === 'fill_level' && l.fill_percent != null) {
      var q = Math.ceil(left - 1e-9);
      var open = Math.min(100, Math.round((left - (q - 1)) * 100));
      return open + '%' + (q > 1 ? ' + ' + (q - 1) + ' full' : '');
    }
    return qtyUnit(left, l.unit);
  }
  // What a deduction is in words: ounces for a sized thing, units otherwise.
  function takeText(l, deduct) {
    if (l.measure_unit && l.per_package) {
      var amt = deduct * l.per_package;
      return (amt >= 10 ? Math.round(amt) : round(amt, amt < 1 ? 2 : 1)) + ' ' + l.measure_unit;
    }
    return qtyUnit(deduct, l.unit);
  }

  function showReview(p) {
    plan = p;
    var box = document.getElementById('reviewBox');
    box.textContent = '';
    box.hidden = false;
    box.appendChild(rc.el('h3', null, 'Take this off your inventory?'));
    box.appendChild(rc.el('p', 'muted', 'Check each amount. Pick Round up or Other amount to change one, Skip to leave it alone.'));

    var choices = []; // per line: function returning the deduction
    var lastIng = null;
    p.lines.forEach(function (l) {
      if (l.ingredient_id !== lastIng) {
        box.appendChild(rc.el('h4', 'rv-ing', l.ingredient));
        lastIng = l.ingredient_id;
      }
      var line = rc.el('div', 'rv-line' + (l.tiny ? ' tiny' : ''));
      line.appendChild(rc.el('b', null, l.item_name));
      line.appendChild(rc.el('div', 'muted', 'uses ' + num(l.used) + (l.used_unit ? ' ' + l.used_unit : '') + ' · have ' + (l.tracking_mode === 'fill_level' ? afterText(l, 0) : qtyUnit(l.quantity, l.unit))));
      if (l.tiny) line.appendChild(rc.el('div', 'rv-tiny', 'Tiny amount — choose how to count it.'));

      var sel = rc.el('select', 'rv-select');
      sel.setAttribute('aria-label', 'Amount for ' + l.item_name);
      var opts = [];
      if (l.counted) {
        opts.push(['whole', 'Take ' + takeText(l, l.deduct)]);
      } else {
        opts.push(['exact', 'Exact: ' + takeText(l, l.exact)]);
        if (l.round_up > l.exact + 1e-9) opts.push(['up', 'Round up: ' + takeText(l, l.round_up)]);
      }
      opts.push(['skip', 'Skip — take nothing']);
      opts.push(['other', 'Other amount…']);
      opts.forEach(function (o) {
        var op = document.createElement('option');
        op.value = o[0];
        op.textContent = o[1];
        sel.appendChild(op);
      });
      line.appendChild(sel);

      var typed = rc.el('input', 'rv-typed');
      typed.type = 'text';
      typed.inputMode = 'decimal';
      typed.setAttribute('autocomplete', 'off');
      typed.placeholder = l.measure_unit ? 'amount in ' + l.measure_unit : 'how many' + (l.unit ? ' ' + l.unit : '');
      typed.hidden = true;
      line.appendChild(typed);

      var leaves = rc.el('div', 'rv-after');
      line.appendChild(leaves);

      function value() {
        var v = sel.value;
        var d;
        if (v === 'skip') d = 0;
        else if (v === 'up') d = l.round_up;
        else if (v === 'other') {
          var a = rc.parseAmount(typed.value);
          d = a && a.min != null ? (l.measure_unit && l.per_package ? a.min / l.per_package : a.min) : 0;
        } else d = l.deduct;
        return Math.min(d, held(l));
      }
      function refresh() {
        typed.hidden = sel.value !== 'other';
        var d = value();
        leaves.textContent = d > 0 ? 'Leaves ' + afterText(l, d) : 'Stays as it is';
      }
      sel.addEventListener('change', function () { refresh(); if (sel.value === 'other') typed.focus(); });
      typed.addEventListener('input', refresh);
      refresh();
      choices.push({ line: l, value: value });
      box.appendChild(line);
    });

    if (p.unplanned.length) {
      var un = rc.el('div', 'rv-unplanned');
      un.appendChild(rc.el('b', null, 'Not taken off — do these by hand:'));
      p.unplanned.forEach(function (u) { un.appendChild(rc.el('div', 'muted', u.ingredient + ' (' + u.reason + ')')); });
      box.appendChild(un);
    }
    if (!p.lines.length) box.appendChild(rc.el('p', null, 'Nothing here can be taken off automatically.'));

    var acts = rc.el('div', 'rv-actions');
    var go = rc.el('button', 'prep-cooked', 'Take it off');
    go.type = 'button';
    go.addEventListener('click', function () {
      var lines = choices.map(function (c) { return { item_id: c.line.item_id, deduct: round(c.value(), 3) }; })
        .filter(function (l) { return l.deduct > 0; });
      if (!lines.length) { finish('Nothing taken off.', null); return; }
      go.disabled = true;
      rc.apiFetch('/recipes/' + encodeURIComponent(id) + '/cooked?scale=' + factor, { method: 'POST', body: JSON.stringify({ lines: lines }) })
        .then(function (r) {
          lastEvent = r.event_id;
          finish('Took ' + plural(r.items.length, 'item') + ' off your inventory.', r.event_id);
        }).catch(function (err) { go.disabled = false; alert(err.message); });
    });
    var cancel = rc.el('button', 'small', 'Not yet');
    cancel.type = 'button';
    cancel.addEventListener('click', function () { box.hidden = true; });
    acts.appendChild(go);
    acts.appendChild(cancel);
    box.appendChild(acts);
    box.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function finish(text, eventId) {
    document.getElementById('reviewBox').hidden = true;
    var msg = document.getElementById('doneMsg');
    msg.hidden = false;
    msg.textContent = text + ' ';
    if (eventId) {
      var undo = rc.el('button', 'small', 'Undo');
      undo.type = 'button';
      undo.addEventListener('click', function () {
        undo.disabled = true;
        rc.apiFetch('/recipes/cooked/' + eventId + '/undo', { method: 'POST', body: '{}' }).then(function (r) {
          msg.textContent = 'Put back: ' + (r.restored.length ? r.restored.join(', ') : 'nothing') + '.' +
            (r.skipped.length ? ' Left alone because they changed since: ' + r.skipped.join(', ') + '.' : '');
          lastEvent = null;
          runCheck();
        }).catch(function (err) { undo.disabled = false; alert(err.message); });
      });
      msg.appendChild(undo);
    }
    msg.scrollIntoView({ behavior: 'smooth', block: 'center' });
    runCheck();
  }

  document.getElementById('cookedBtn').addEventListener('click', function () {
    var using = store(usingKey()) || {};
    document.getElementById('doneMsg').hidden = true;
    rc.apiFetch('/recipes/' + encodeURIComponent(id) + '/cook-plan?scale=' + factor, { method: 'POST', body: JSON.stringify({ using: using }) })
      .then(showReview).catch(function (err) { alert(err.message); });
  });

  document.getElementById('resetBtn').addEventListener('click', function () {
    store(progressKey(), null);
    render();
  });

  // --- Loading and scaling ---------------------------------------------------------

  function runCheck() {
    return rc.apiFetch('/recipes/' + encodeURIComponent(id) + '/check?scale=' + factor).then(function (c) {
      checked = c;
      render();
    });
  }
  function load() {
    return rc.apiFetch('/recipes/' + encodeURIComponent(id) + '?scale=' + factor).then(function (r) {
      recipe = r;
      render();
      return runCheck();
    });
  }
  function setScale(f) {
    factor = f;
    var url = new URL(window.location.href);
    url.searchParams.set('scale', String(f));
    history.replaceState(null, '', url.pathname + url.search);
    document.getElementById('reviewBox').hidden = true;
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

  rc.start(function () {
    if (!id) { window.location.href = 'recipes.html'; return; }
    var saved = store(timersKey());
    if (saved && saved.length) {
      timers = saved.map(function (t) { return { key: t.key, label: t.label, endsAt: t.endsAt, rang: t.endsAt <= Date.now() }; });
      ensureTick();
    }
    load().then(function () { drawTimers(); holdAwake(); })
      .catch(function (err) { alert(err.message); window.location.href = 'recipes.html'; });
  });
})();
