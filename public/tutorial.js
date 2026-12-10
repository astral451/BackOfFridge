// Tutorial pages: ?t=<id> shows one animated walkthrough with its written
// steps underneath; no ?t shows the list of tutorials. The phone screens are
// drawn here (see tutorial.css), not captured from the live app, so when the
// app's screens change, update the matching scene below.
(function () {
  var CAM = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>';
  function at(t) { return t ? ' data-t="' + t + '"' : ''; }

  // ----- list screen -----
  function row(r) {
    return '<div class="t-row ' + (r.cls || '') + '"' + at(r.t) + '>' +
      '<div class="t-rm"><div class="t-rn">' + r.name + (r.badge ? ' <span class="t-badge">' + r.badge + '</span>' : '') + '</div>' +
      '<div class="t-rmeta"' + at(r.mt) + '>' + r.meta + '</div></div>' +
      '<div class="t-sw"><div class="t-st"' + at(r.st) + '><i>&minus;</i><i>+</i></div><em>' + r.qty + '</em></div>' +
      '<div class="t-ovf"' + at(r.ot) + '>&#8943;</div>' + (r.menu || '') + '</div>';
  }
  var MILK = function (o) { o = o || {}; return { name: 'Whole milk', meta: 'in 2 days', qty: o.qty || '2 gal', cls: 'soon', badge: 'Soon', t: 'milk', mt: 'milkmeta', ot: 'more', st: 'milkqty', menu: o.menu }; };
  var EGGS = { name: 'Eggs', meta: 'in 19 days', qty: '12 ct', t: 'eggs' };
  var CHEDDAR = { name: 'Cheddar block', meta: 'in 34 days', qty: '1 lb' };
  var YOGURT = { name: 'Greek yogurt', meta: '3 days ago', qty: '4 ct', cls: 'exp', t: 'yogrow' };
  function menu(withUndo, hot) {
    var items = ['Throw out', 'Consumed'];
    if (withUndo) items.push('Undo');
    items = items.concat(['Edit', 'Track by fill level', 'Buy again', 'Delete']);
    return '<div class="t-menu"' + at('menu') + '>' + items.map(function (n) {
      var key = { 'Consumed': 'consumed', 'Undo': 'undo', 'Buy again': 'buyagain' }[n];
      return '<div' + at(key) + (hot === n ? ' class="hot"' : '') + '>' + n + '</div>';
    }).join('') + '</div>';
  }
  // o: rows, chip ('Active' default), search, nav (show the header links)
  function list(o) {
    o = o || {};
    var chip = o.chip || 'Active';
    var chips = [['All', ''], ['Active', ''], ['Expiring soon', 'chipsoon'], ['Low stock', '']].map(function (c) {
      return '<span class="t-chip' + (c[0] === chip ? ' on' : '') + '"' + at(c[1]) + '>' + c[0] + '</span>';
    }).join('');
    var nav = ['Lists', 'Recipes', 'At a glance', 'Locations', 'Tags', 'Settings', 'Help'].map(function (n) {
      return '<span' + (n === 'Locations' ? at('navloc') : '') + '>' + n + '</span>';
    }).join('');
    return '<div class="t-h"><b>BackOfFridge</b><small>' + (o.stats || '9 active · 1 expiring soon · 1 expired') + '</small><div class="t-nav">' + nav + '</div></div>' +
      '<div class="t-chips">' + chips + '</div>' +
      '<div class="t-search' + (o.search ? ' val' : '') + '"' + at('search') + '>' + (o.search ? o.search + '<span class="t-caret"></span>' : 'Search...') + '</div>' +
      '<div class="t-grp"' + at('grp') + '><span>Fridge</span><span>&#9662;</span></div>' +
      '<div class="t-rows">' + (o.rows || []).map(row).join('') + '</div>' +
      '<div class="t-bar"><div class="t-qa">Quick add… milk, 1 gallon, fridge, dairy</div><div class="t-sq sec">' + CAM + '</div><div class="t-sq"' + at('plus') + '>+</div></div>';
  }
  function dialog(val) {
    return list({ rows: [MILK(), EGGS, CHEDDAR] }) + '<div class="t-dim"></div><div class="t-dlg"><p>How many "Whole milk" to mark as consumed? (2 on hand)</p>' +
      '<div class="t-in t-caret"' + at('dlgin') + '>' + val + '</div><div class="t-acts"><span>Cancel</span><span class="ok">OK</span></div></div>';
  }

  // ----- Manage Locations page -----
  function locPage(o) {
    o = o || {};
    return '<div class="t-page"><div class="t-top"><h4>Manage Locations</h4><span class="t-back">&larr; Back to inventory</span></div>' +
      '<div class="t-add"><div class="t-field' + (o.typed ? '' : ' ph') + '"' + at('locname') + '>' + (o.typed ? o.typed + '<span class="t-caret"></span>' : 'New location name') + '</div><div class="t-addbtn"' + at('addbtn') + '>+ Add</div></div>' +
      (o.rows || []).map(function (n, i) {
        return '<div class="t-mrow"><div>' + n + '<small' + (i === 0 ? at('count') : '') + '>0 items</small></div><div class="t-del">Delete</div></div>';
      }).join('') + '</div>';
  }

  // ----- Log a purchase card -----
  // o: name, qty, loc, chip, summary, caret (cursor in the name box)
  function card(o) {
    o = o || {};
    var tiles = ['Fridge', 'Freezer', 'Pantry'].map(function (n) {
      return '<span class="t-tile' + (o.loc === n ? ' on' : '') + '"' + at('tile-' + n.toLowerCase()) + '>' + n + '</span>';
    }).join('') + '<span class="t-tile new">+ New</span>';
    var chips = ['3 days', '1 wk', '2 wk', '4 wk', '3 mo', '6 mo', '1 yr', 'None'].map(function (n) {
      return '<span class="t-ec' + (o.chip === n ? ' on' : '') + '"' + at(n === '1 wk' ? 'chip-1w' : '') + '>' + n + '</span>';
    }).join('');
    return '<div class="t-card"><div class="t-x">&#10005;</div><h4>Log a purchase</h4>' +
      '<div class="t-prod"><div class="t-field' + (o.name ? '' : ' ph') + '"' + at('name') + '>' + (o.name ? o.name + (o.caret ? '<span class="t-caret"></span>' : '') : 'Item name') + '</div>' +
      '<div class="t-qty"' + at('qty') + '>Qty <span class="t-sb">&minus;</span><span class="t-qv">' + (o.qty || '1') + '</span><span class="t-sb">+</span></div></div>' +
      '<div class="t-sec"' + at('where') + '><h5>Where</h5><div class="t-tiles">' + tiles + '</div></div>' +
      '<div class="t-sec"' + at('expsec') + '><h5>Expires <span class="t-seg"><span class="on">Approx</span><span>Exact date</span></span></h5><div class="t-exp">' + (o.summary || '') + '</div><div class="t-grid">' + chips + '</div></div>' +
      '<div class="t-more">More details (unit, category, tag, notes) &#9662;</div>' +
      '<div class="t-foot"><div class="t-save"' + at('save') + '>Save</div><div class="t-save alt">Save &amp; scan next</div></div></div>';
  }

  var BASE = [EGGS, CHEDDAR];
  var TUTORIALS = [
    { id: 'locations', title: 'Add your locations', blurb: 'Fridge, freezer, pantry: the places you keep food.',
      intro: 'Every item lives somewhere. Set up your places first, and picking one later takes a single tap.',
      steps: [
        { t: 'navloc', tap: 1, title: 'Open Locations', body: 'On the main page, tap Locations in the header at the top.', html: function () { return list({ rows: BASE }); } },
        { t: 'locname', title: 'Type a name', body: 'The Manage Locations page opens. Type the name of a place you keep food, such as Fridge.', html: function () { return locPage({ typed: 'Fridge' }); } },
        { t: 'addbtn', tap: 1, title: 'Tap + Add', body: 'The new location joins the list below.', html: function () { return locPage({ typed: 'Fridge' }); } },
        { t: 'locname', title: 'Add the rest', body: 'Repeat for each place: Freezer, Pantry, a garage shelf, anywhere you store food.', html: function () { return locPage({ typed: 'Freezer', rows: ['Fridge'] }); } },
        { t: 'count', title: 'See what each holds', body: 'Each location shows how many items are in it. Delete only works on an empty location, so nothing gets lost by accident.', html: function () { return locPage({ rows: ['Fridge', 'Freezer', 'Pantry'] }); } }
      ] },
    { id: 'add-item', title: 'Add what you have', blurb: 'Log an item with a place and an expiration.',
      intro: 'Logging an item takes about ten seconds: a name, how many, where it goes and roughly when it expires.',
      steps: [
        { t: 'plus', tap: 1, title: 'Tap +', body: 'The + button at the bottom opens the Log a purchase card.', html: function () { return list({ rows: BASE }); } },
        { t: 'name', title: 'Type the name', body: 'Start with what it is, for example Whole milk.', html: function () { return card({ name: 'Whole milk', caret: 1 }); } },
        { t: 'qty', title: 'Set how many', body: 'Use the − and + buttons next to Qty. Leave it at 1 for a single item.', html: function () { return card({ name: 'Whole milk', qty: '2' }); } },
        { t: 'tile-fridge', tap: 1, title: 'Tap where it goes', body: 'Pick one of your locations. + New adds a location without leaving the card.', html: function () { return card({ name: 'Whole milk', qty: '2', loc: 'Fridge' }); } },
        { t: 'chip-1w', tap: 1, title: 'Say roughly when it expires', body: 'Tap an approximate time, from 3 days to 1 yr. Exact date picks a specific day, and None is for food that does not expire.', html: function () { return card({ name: 'Whole milk', qty: '2', loc: 'Fridge', chip: '1 wk', summary: 'Expires in 1 week' }); } },
        { t: 'save', tap: 1, title: 'Tap Save', body: 'Save & scan next saves and clears the card so you can keep going.', html: function () { return card({ name: 'Whole milk', qty: '2', loc: 'Fridge', chip: '1 wk', summary: 'Expires in 1 week' }); } },
        { t: 'milk', title: 'It is on the list', body: 'The new item appears under its location with its expiration.', html: function () { var m = MILK(); m.meta = 'in 7 days'; m.cls = 'fresh'; m.badge = ''; return list({ rows: [m, EGGS, CHEDDAR], stats: '10 active · 0 expiring soon · 0 expired' }); } }
      ] },
    { id: 'read-list', title: 'Look at the list', blurb: 'Read what you have and what needs using first.',
      intro: 'The main list answers one question: what do we have, and what should we use first?',
      steps: [
        { t: 'grp', title: 'Grouped by location', body: 'Each location is a heading. Tap a heading to fold that group away. By location / All items switches to one flat list.', html: function () { return list({ rows: [MILK(), EGGS, CHEDDAR, YOGURT] }); } },
        { t: 'milkmeta', title: 'When it expires', body: 'Each row says when: in 2 days, expires today, or 3 days ago. Anything due within 3 days turns yellow.', html: function () { return list({ rows: [MILK(), EGGS, CHEDDAR, YOGURT] }); } },
        { t: 'yogrow', title: 'Expired is red', body: 'Past its date, a row turns red so it stands out.', html: function () { return list({ rows: [MILK(), EGGS, CHEDDAR, YOGURT] }); } },
        { t: 'chipsoon', tap: 1, title: 'Show only what is due soon', body: 'The chips filter the list: All, Active, Expiring soon and Low stock. Tap Expiring soon.', html: function () { return list({ rows: [MILK(), EGGS, CHEDDAR, YOGURT] }); } },
        { t: 'milk', title: 'Just the urgent ones', body: 'Only items due within 3 days remain. Tap Active to see everything again.', html: function () { return list({ chip: 'Expiring soon', rows: [MILK()] }); } },
        { t: 'search', title: 'Search by name', body: 'Type in Search to find an item. Filters below it narrows by location or tag.', html: function () { return list({ search: 'egg', rows: [EGGS] }); } }
      ] },
    { id: 'use-up', title: 'Use things up', blurb: 'Mark food consumed or thrown out, and undo mistakes.',
      intro: 'When you use something, tell the app so the list stays true. Consumed and thrown out are kept separate, so you can see what was wasted.',
      steps: [
        { t: 'more', title: 'Every item has a ⋯ button', body: 'The + and − buttons change the count by one. Everything else starts with the ⋯ button on the row.', html: function () { return list({ rows: [MILK(), EGGS, CHEDDAR] }); } },
        { t: 'menu', title: 'Everything else is in here', body: 'Throw out, Consumed, Edit, Track by fill level, Buy again and Delete. Undo appears after you change something.', html: function () { return list({ rows: [MILK({ menu: menu(false) }), EGGS, CHEDDAR] }); } },
        { t: 'consumed', tap: 1, title: 'Choose Consumed', body: 'Use this when you ate or used it. Throw out is the same idea for food that went bad.', html: function () { return list({ rows: [MILK({ menu: menu(false, 'Consumed') }), EGGS, CHEDDAR] }); } },
        { t: 'dlgin', title: 'Say how many', body: 'Two gallons are on hand. Enter 1 to mark just one as used. Leave the number to use them all.', html: function () { return dialog('1'); } },
        { t: 'milkqty', title: 'The count drops', body: 'One gallon is left. When the last one is marked consumed, the item leaves the Active list.', html: function () { return list({ rows: [MILK({ qty: '1 gal' }), EGGS, CHEDDAR] }); } },
        { t: 'undo', tap: 1, title: 'Made a mistake? Undo', body: 'Open ⋯ again and choose Undo. It reverses your most recent change to that item, one step back.', html: function () { return list({ rows: [MILK({ qty: '1 gal', menu: menu(true, 'Undo') }), EGGS, CHEDDAR] }); } },
        { t: 'milkqty', title: 'Back where it was', body: 'Two gallons again, and the change is recorded in the item history.', html: function () { return list({ rows: [MILK(), EGGS, CHEDDAR] }); } }
      ] },
    { id: 'buy-again', title: 'Buy it again', blurb: 'Restock something without retyping it.',
      intro: 'When you buy something you have bought before, start from the old item instead of typing it all again.',
      steps: [
        { t: 'more', title: 'Open the ⋯ menu', body: 'Find the item you bought again and tap its ⋯ button.', html: function () { return list({ rows: [MILK(), EGGS, CHEDDAR] }); } },
        { t: 'buyagain', tap: 1, title: 'Choose Buy again', body: 'It starts a new purchase from this item.', html: function () { return list({ rows: [MILK({ menu: menu(false, 'Buy again') }), EGGS, CHEDDAR] }); } },
        { t: 'expsec', title: 'The card is filled in', body: 'Name, location and how many you bought last time are already there. The expiration is blank, because it changes with every purchase.', html: function () { return card({ name: 'Whole milk', qty: '2', loc: 'Fridge' }); } },
        { t: 'chip-1w', tap: 1, title: 'Set the new expiration', body: 'Tap roughly when this one expires.', html: function () { return card({ name: 'Whole milk', qty: '2', loc: 'Fridge', chip: '1 wk', summary: 'Expires in 1 week' }); } },
        { t: 'save', tap: 1, title: 'Tap Save', body: 'Change anything that is different this time first, such as the quantity.', html: function () { return card({ name: 'Whole milk', qty: '2', loc: 'Fridge', chip: '1 wk', summary: 'Expires in 1 week' }); } },
        { t: 'newmilk', title: 'A new purchase is logged', body: 'It is recorded with today as the purchase date. The older one stays on the list until you use it up.', html: function () { return list({ rows: [MILK(), { name: 'Whole milk', meta: 'in 7 days', qty: '2 gal', cls: 'fresh', t: 'newmilk' }, EGGS] }); } }
      ] }
  ];

  var $ = function (id) { return document.getElementById(id); };
  var reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  var id = (location.search.match(/[?&]t=([\w-]+)/) || [])[1];
  var idx = -1;
  TUTORIALS.forEach(function (t, i) { if (t.id === id) idx = i; });

  function esc(s) { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;'); }

  if (idx < 0) { renderIndex(); return; }

  var T = TUTORIALS[idx], step = 0, playing = !reduce, timer = null, DUR = 4200;
  document.title = 'BackOfFridge - ' + T.title;
  $('pageTitle').textContent = T.title;

  var app = $('app');
  app.innerHTML =
    '<p class="tut-lede">' + esc(T.intro) + '</p>' +
    '<div class="tut-stage"><div class="tut-phone"><div class="tut-screen" id="screen"><div class="tut-content" id="content"></div><div class="tut-ring" id="ring"></div><div class="tut-tap" id="tap"></div></div></div>' +
    '<div class="tut-now" aria-live="polite"><div class="tut-stepno" id="stepno"></div><b id="stepTitle"></b><span id="stepBody"></span></div>' +
    '<div class="tut-controls"><button type="button" id="prev">&larr; Back</button><button type="button" class="tut-play" id="play">Pause</button><button type="button" id="next">Next &rarr;</button></div>' +
    '<div class="tut-dots" id="dots"></div></div>' +
    '<h2 class="tut-h2">Step by step</h2><ol class="tut-steps" id="steps"></ol>' +
    '<p class="tut-note">The pictures are drawn to match the app, with made-up items.</p>' +
    '<div class="tut-nav" id="tutNav"></div>';

  var dots = $('dots'), steps = $('steps');
  T.steps.forEach(function (s, i) {
    var d = document.createElement('button'); d.type = 'button'; d.className = 'tut-dot'; d.setAttribute('aria-label', 'Go to step ' + (i + 1));
    d.addEventListener('click', function () { go(i); }); dots.appendChild(d);
    var li = document.createElement('li'); li.innerHTML = '<div><b>' + esc(s.title) + '</b><span>' + esc(s.body) + '</span></div>';
    li.addEventListener('click', function () { go(i); }); steps.appendChild(li);
  });
  var nav = $('tutNav');
  var prevT = TUTORIALS[idx - 1], nextT = TUTORIALS[idx + 1];
  nav.innerHTML = '<a href="' + (prevT ? 'tutorial.html?t=' + prevT.id : 'help.html') + '">&larr; ' + (prevT ? esc(prevT.title) : 'Quick start') + '</a>' +
    (nextT ? '<a href="tutorial.html?t=' + nextT.id + '">' + esc(nextT.title) + ' &rarr;</a>' : '<a href="help.html">Quick start &rarr;</a>');

  function place(name, doTap) {
    var ring = $('ring'), tap = $('tap'), screen = $('screen');
    var el = screen.querySelector('.tut-content [data-t="' + name + '"]');
    if (!el) { ring.classList.remove('on'); return; }
    var sr = screen.getBoundingClientRect(), r = el.getBoundingClientRect(), pad = 4;
    var x = r.left - sr.left - pad, y = r.top - sr.top - pad, w = r.width + pad * 2, h = r.height + pad * 2;
    ring.style.left = x + 'px'; ring.style.top = y + 'px'; ring.style.width = w + 'px'; ring.style.height = h + 'px';
    ring.classList.add('on');
    tap.style.left = (x + w / 2) + 'px'; tap.style.top = (y + h / 2) + 'px';
    tap.classList.remove('go'); void tap.offsetWidth;
    if (doTap) tap.classList.add('go');
  }
  function show() {
    var s = T.steps[step], c = $('content');
    c.innerHTML = s.html();
    c.classList.remove('swap'); void c.offsetWidth; if (!reduce) c.classList.add('swap');
    place(s.t, !!s.tap && !reduce);
    $('stepno').textContent = 'STEP ' + (step + 1) + ' OF ' + T.steps.length;
    $('stepTitle').textContent = s.title;
    $('stepBody').textContent = s.body;
    for (var i = 0; i < dots.children.length; i++) {
      dots.children[i].className = 'tut-dot' + (i < step ? ' done' : i === step ? ' now' : '');
      steps.children[i].className = i === step ? 'now' : '';
    }
    $('play').textContent = playing ? 'Pause' : 'Play';
  }
  function schedule() {
    clearTimeout(timer);
    if (!playing) return;
    timer = setTimeout(function () { step = (step + 1) % T.steps.length; show(); schedule(); }, DUR);
  }
  function go(i) { var n = T.steps.length; step = (i + n) % n; show(); schedule(); }
  $('prev').addEventListener('click', function () { go(step - 1); });
  $('next').addEventListener('click', function () { go(step + 1); });
  $('play').addEventListener('click', function () { playing = !playing; show(); schedule(); });

  function start() { show(); schedule(); }
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(start); else start();

  function renderIndex() {
    document.title = 'BackOfFridge - Tutorials';
    $('pageTitle').textContent = 'Tutorials';
    $('app').innerHTML = '<p class="tut-lede">Short animated walkthroughs, each with the steps written out underneath.</p><ol class="tut-index">' +
      TUTORIALS.map(function (t, i) { return '<li><a href="tutorial.html?t=' + t.id + '"><b>' + (i + 1) + '. ' + esc(t.title) + '</b><span>' + esc(t.blurb) + '</span></a></li>'; }).join('') + '</ol>';
  }
})();
