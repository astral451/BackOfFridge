// Suggestions while typing a name: the household's own products
// (GET /api/product-names), as tappable rows under the box. Shared by the
// shopping list, the Lists page's "Forgot something?" box, and (later)
// the entry card's name box. A plain list of buttons rather than a
// <datalist>, which iOS Safari shows unreliably.
//
//   NameSuggest.attach(input, {
//     onPick: function (product) {},    // { name, barcode, unit, in_stock, bought }
//     note: function (product) {},      // optional extra words for a row ("on the list")
//   });
(function () {
  var MAX = 6;
  var STALE_MS = 60 * 1000;
  var names = null;
  var loadedAt = 0;
  var loading = null;

  function load() {
    if (names && Date.now() - loadedAt < STALE_MS) return Promise.resolve(names);
    if (loading) return loading;
    loading = fetch('/api/product-names').then(function (r) { return r.ok ? r.json() : []; })
      .then(function (list) { names = list; loadedAt = Date.now(); loading = null; return names; })
      .catch(function () { loading = null; return names || []; });
    return loading;
  }

  // Higher is better: the whole name starts with it, then any word does,
  // then it's somewhere inside; every word typed must appear.
  function score(name, q) {
    var n = name.toLowerCase();
    var words = q.split(/\s+/).filter(Boolean);
    if (!words.every(function (w) { return n.indexOf(w) !== -1; })) return 0;
    if (n.indexOf(q) === 0) return 3;
    if (new RegExp('(^|[^a-z0-9])' + q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).test(n)) return 2;
    return 1;
  }

  function matches(q) {
    q = q.trim().toLowerCase();
    if (!q || !names) return [];
    return names
      .map(function (p) { return { p: p, s: score(p.name, q) }; })
      .filter(function (x) { return x.s > 0 && x.p.name.toLowerCase() !== q; })
      // What's in stock first; things used up only after (or alone, when
      // nothing matching is in stock).
      .sort(function (a, b) { return (b.p.in_stock > 0) - (a.p.in_stock > 0) || b.s - a.s || b.p.bought - a.p.bought; })
      .slice(0, MAX)
      .map(function (x) { return x.p; });
  }

  function stockText(p) {
    if (p.in_stock > 0) return p.in_stock + (p.unit ? ' ' + p.unit : '') + ' in stock';
    return 'none left';
  }

  function attach(input, opts) {
    opts = opts || {};
    var box = document.createElement('ul');
    box.className = 'suggest-box';
    box.hidden = true;
    box.setAttribute('role', 'listbox');
    input.setAttribute('autocomplete', 'off');
    // Under the input's own row (its form), full width.
    var anchor = input.closest('form') || input;
    anchor.parentNode.insertBefore(box, anchor.nextSibling);

    var shownKey = '';
    var pressing = false; // a tap on a row is under way: don't close on blur
    function hide() { box.hidden = true; box.textContent = ''; shownKey = ''; }
    function show() {
      var list = matches(input.value);
      // Same rows as already showing: leave them be, so a tap isn't lost
      // to the row being rebuilt under the finger.
      var key = list.map(function (p) { return p.name + '|' + p.in_stock + '|' + (opts.note ? opts.note(p) : ''); }).join('\n');
      if (key === shownKey && !box.hidden) return;
      shownKey = key;
      box.textContent = '';
      box.hidden = !list.length;
      list.forEach(function (p) {
        var li = document.createElement('li');
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'suggest-row';
        b.setAttribute('role', 'option');
        var n = document.createElement('span');
        n.className = 'suggest-name';
        n.textContent = p.name;
        var d = document.createElement('span');
        d.className = 'suggest-detail';
        var extra = opts.note ? opts.note(p) : '';
        d.textContent = [stockText(p), extra].filter(Boolean).join(' · ');
        b.appendChild(n);
        b.appendChild(d);
        // Before the input's blur, so the tap isn't lost.
        b.addEventListener('pointerdown', function () { pressing = true; });
        b.addEventListener('mousedown', function (e) { e.preventDefault(); });
        b.addEventListener('click', function () {
          pressing = false;
          input.value = p.name;
          hide();
          if (opts.onPick) opts.onPick(p);
        });
        li.appendChild(b);
        box.appendChild(li);
      });
    }

    input.addEventListener('focus', function () { load().then(show); });
    input.addEventListener('input', function () { load().then(show); });
    input.addEventListener('blur', function () {
      setTimeout(function () { if (!pressing) hide(); pressing = false; }, 200);
    });
    input.addEventListener('keydown', function (e) { if (e.key === 'Escape') hide(); });
    if (input.form) input.form.addEventListener('submit', hide);
    return { hide: hide, refresh: function () { loadedAt = 0; } };
  }

  window.NameSuggest = { attach: attach, load: load };
})();
