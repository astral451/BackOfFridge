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
      '<div class="t-rm"><div class="t-rn">' + r.name + (r.badge ? ' <span class="t-badge' + (r.low ? ' low' : '') + '">' + r.badge + '</span>' : '') + '</div>' +
      (r.meta ? '<div class="t-rmeta"' + at(r.mt) + '>' + r.meta + '</div>' : '') + '</div>' +
      '<div class="t-sw"><div class="t-st"' + at(r.st) + '><i' + at(r.minus) + '>&minus;</i><i>+</i></div>' +
      (r.edit ? '<div class="t-qedit"' + at('qedit') + '>' + r.edit + '<span class="t-caret"></span><small>%</small></div>' : '<em' + at(r.qt) + '>' + r.qty + '</em>') +
      (r.fill != null ? '<div class="t-track"' + at('track') + '><div style="width:' + r.fill + '%"></div></div>' : '') + '</div>' +
      '<div class="t-ovf"' + at(r.ot) + '>&#8943;</div>' + (r.menu || '') + '</div>';
  }
  var MILK = function (o) { o = o || {}; return { name: 'Whole milk', meta: 'in 2 days', qty: o.qty || '2 gal', cls: 'soon', badge: 'Soon', t: 'milk', mt: 'milkmeta', ot: 'more', st: 'milkqty', menu: o.menu }; };
  var EGGS = { name: 'Eggs', meta: 'in 19 days', qty: '12 ct', t: 'eggs' };
  var CHEDDAR = { name: 'Cheddar block', meta: 'in 34 days', qty: '1 lb' };
  var YOGURT = { name: 'Greek yogurt', meta: '3 days ago', qty: '4 ct', cls: 'exp', t: 'yogrow' };
  var BERRIES = function (o) { o = o || {}; return { name: 'Strawberries', meta: '3 days ago', qty: '1 pack', cls: o.gone ? 'exp gone' : 'exp', t: 'berries', ot: 'more', menu: o.menu }; };
  var WATER = function (o) { o = o || {}; return { name: 'Bottled water', qty: o.n + ' bottles', t: 'water', st: 'waterst', minus: 'minus', qt: 'waterqty', ot: 'more', menu: o.menu, edit: o.edit }; };
  var BEANS = { name: 'Canned beans', qty: '6 cans' };
  var PASTA = { name: 'Pasta', qty: '3 boxes' };
  // Orange juice, tracked by count ("1 jug") until pct is given.
  var OJ = function (o) {
    o = o || {};
    var r = { name: 'Orange juice', meta: 'in 6 days', qty: o.pct != null ? o.pct + '%' : '1 jug', fill: o.pct, t: 'oj', st: 'ojst', minus: 'minus', qt: 'ojqty', ot: 'more', menu: o.menu, edit: o.edit };
    if (o.pct != null && o.pct < 25) { r.badge = 'Low'; r.low = 1; }
    return r;
  };
  function menu(withUndo, hot) {
    var items = ['Throw out', 'Consumed'];
    if (withUndo) items.push('Undo');
    items = items.concat(['Edit', 'Track by fill level', 'Buy again', 'Delete']);
    return '<div class="t-menu"' + at('menu') + '>' + items.map(function (n) {
      var key = { 'Consumed': 'consumed', 'Undo': 'undo', 'Buy again': 'buyagain', 'Track by fill level': 'track', 'Throw out': 'throwout', 'Edit': 'edit', 'Delete': 'delete' }[n];
      return '<div' + at(key) + (hot === n ? ' class="hot"' : '') + '>' + n + '</div>';
    }).join('') + '</div>';
  }
  // o: rows, chip ('Active' default), search, nav (show the header links)
  function list(o) {
    o = o || {};
    var chip = o.chip || 'Active';
    var chips = [['All', 'chipall'], ['Active', ''], ['Expiring soon', 'chipsoon'], ['Expired', 'chipexp'], ['Low stock', '']].map(function (c) {
      return '<span class="t-chip' + (c[0] === chip ? ' on' : '') + '"' + at(c[1]) + '>' + c[0] + '</span>';
    }).join('');
    var nav = ['Lists', 'Recipes', 'At a glance', 'Locations', 'Tags', 'Settings', 'Help'].map(function (n) {
      return '<span' + (n === 'Locations' ? at('navloc') : '') + '>' + n + '</span>';
    }).join('');
    return '<div class="t-h"><b>BackOfFridge</b><small>' + (o.stats || '9 active · 1 expiring soon · 1 expired') + '</small><div class="t-nav">' + nav + '</div></div>' +
      '<div class="t-chips">' + chips + '</div>' +
      '<div class="t-search' + (o.search ? ' val' : '') + '"' + at('search') + '>' + (o.search ? o.search + '<span class="t-caret"></span>' : 'Search...') + '</div>' +
      '<div class="t-grp"' + at('grp') + '><span>' + (o.group || 'Fridge') + '</span><span>&#9662;</span></div>' +
      '<div class="t-rows">' + (o.rows || []).map(row).join('') + '</div>' +
      (o.bubble ? bubble(o.bubble) : '') + '<div class="t-bar"><div class="t-qa"' + at('qa') + '>' + (o.qaText || 'Quick add… milk, 1 gallon, fridge, dairy') + '</div><div class="t-sq sec"' + at('cam') + '>' + CAM + '</div><div class="t-sq"' + at('plus') + '>+</div></div>';
  }
  // A native-style question box over a list. rows: the list behind it.
  function dialog(rows, text, val, group) {
    return list({ rows: rows, group: group }) + '<div class="t-dim"></div><div class="t-dlg"><p>' + text + '</p>' +
      '<div class="t-in t-caret"' + at('dlgin') + '>' + val + '</div><div class="t-acts"><span>Cancel</span><span class="ok">OK</span></div></div>';
  }

  // A yes/no box over a list (no text field).
  function confirmBox(rows, text) {
    return list({ rows: rows }) + '<div class="t-dim"></div><div class="t-dlg"><p>' + text + '</p>' +
      '<div class="t-acts"><span>Cancel</span><span class="ok"' + at('dlgok') + '>OK</span></div></div>';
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
  // o: name, qty, unit, unitCaret, loc, chip, summary, caret (cursor in the
  // name box), barcode, status, src {a, b} ("Found on Open Food Facts")
  function card(o) {
    o = o || {};
    var tiles = ['Fridge', 'Freezer', 'Pantry'].map(function (n) {
      return '<span class="t-tile' + (o.loc === n ? ' on' : '') + '"' + at('tile-' + n.toLowerCase()) + '>' + n + '</span>';
    }).join('') + '<span class="t-tile new">+ New</span>';
    var chips = ['3 days', '1 wk', '2 wk', '4 wk', '3 mo', '6 mo', '1 yr', 'None'].map(function (n) {
      var key = n === '1 wk' ? 'chip-1w' : n === '2 wk' ? 'chip-2w' : '';
      return '<span class="t-ec' + (o.chip === n ? ' on' : '') + '"' + at(key) + '>' + n + '</span>';
    }).join('');
    return '<div class="t-card"><div class="t-x">&#10005;</div><h4>' + (o.title || 'Log a purchase') + '</h4>' +
      '<div class="t-brow"><div class="t-field flex1' + (o.barcode ? '' : ' ph') + '"' + at('barcode') + '>' + (o.barcode || 'Barcode (type or scan)') + '</div><div class="t-scanbtn"' + at('scanbtn') + '>' + CAM + ' Scan</div></div>' +
      (o.status ? '<div class="t-status"' + at('status') + '>' + o.status + '</div>' : '') +
      '<div class="t-prod"' + at('prod') + '>' +
      (o.src ? '<div class="t-src"' + at('src') + '><b>' + o.src.a + '</b>' + (o.src.b ? '<span>' + o.src.b + '</span>' : '') + '</div>' : '') +
      '<div class="t-field' + (o.name ? '' : ' ph') + '"' + at('name') + '>' + (o.name ? o.name + (o.caret ? '<span class="t-caret"></span>' : '') : 'Item name') + '</div>' +
      '<div class="t-qty"' + at('qty') + '>Qty <span class="t-sb">&minus;</span><span class="t-qv">' + (o.qty || '1') + '</span><span class="t-sb">+</span><span class="t-qunit"' + at('qunit') + '>' + (o.unit || '') + '</span></div></div>' +
      '<div class="t-sec"' + at('where') + '><h5>Where</h5><div class="t-tiles">' + tiles + '</div></div>' +
      '<div class="t-sec"' + at('expsec') + '><h5>Expires <span class="t-seg"><span class="on">Approx</span><span>Exact date</span></span></h5><div class="t-exp">' + (o.summary || '') + '</div><div class="t-grid">' + chips + '</div></div>' +
      '<div class="t-details"><div class="t-field' + (o.unit ? '' : ' ph') + '"' + at('unit') + '>' + (o.unit ? o.unit : 'Unit') + (o.unitCaret ? '<span class="t-caret"></span>' : '') + '</div><div class="t-field">Perishable</div><div class="t-field ph">Tag</div><div class="t-field ph">Notes</div></div>' +
      '<div class="t-foot"><div class="t-save"' + at('save') + '>' + (o.saveLabel || 'Save') + '</div>' + (o.saveLabel ? '' : '<div class="t-save alt">Save &amp; scan next</div>') + '</div></div>';
  }
  function camera() {
    return '<div class="t-cam"><div class="t-camhint">Point at the barcode</div><div class="t-vf"' + at('vf') + '><div class="t-code"></div><div class="t-line"></div></div><div class="t-shutter"' + at('shutter') + '></div></div>';
  }
  // The phone keyboard's microphone: a speech bubble over the list.
  function bubble(text) {
    return '<div class="t-bubble"' + at('bubble') + '><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="9" y="3" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg><span>&ldquo;' + text + '&rdquo;</span></div>';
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
    { id: 'quick-add', title: 'Add by voice or typing', blurb: 'Say or type one line and the entry fills itself in.',
      intro: 'Instead of filling in the card field by field, say the whole thing in one go. The app works out the name, how many, the size, where it goes and when it expires.',
      steps: [
        { t: 'qa', tap: 1, title: 'Tap the quick add box', body: 'It is the long box at the bottom of the list. Your keyboard opens.', html: function () { return list({ rows: BASE }); } },
        { t: 'bubble', title: 'Say it, with a few key words', body: 'Tap the microphone on your keyboard and say it all. Say the words "quantity" and "size" between the numbers, so your phone does not run them together. Typing works the same way.', html: function () { return list({ rows: BASE, bubble: 'Greek yogurt, quantity four, size 5 ounces, fridge, in two weeks' }); } },
        { t: 'plus', tap: 1, title: 'Press Return or tap +', body: 'Your words appear in the box. Pressing Return, or tapping +, sends them to the entry card. Nothing is saved yet.', html: function () { return list({ rows: BASE, qaText: 'Greek yogurt quantity four size 5 ounces fridge in two weeks' }); } },
        { t: 'name', title: 'The name comes first', body: 'The words before the number become the name: Greek yogurt.', html: function () { return card({ name: 'Greek yogurt', qty: '4', unit: '5 oz', loc: 'Fridge', chip: '2 wk', summary: 'Expires in 2 weeks' }); } },
        { t: 'qty', title: 'How many, and how big', body: 'Quantity four is the count. Size 5 ounces is the size of each one, shown beside the count.', html: function () { return card({ name: 'Greek yogurt', qty: '4', unit: '5 oz', loc: 'Fridge', chip: '2 wk', summary: 'Expires in 2 weeks' }); } },
        { t: 'where', title: 'Where it goes', body: 'Fridge matches one of your locations. A close match is enough, so "kitchen fridge" can still find Fridge.', html: function () { return card({ name: 'Greek yogurt', qty: '4', unit: '5 oz', loc: 'Fridge', chip: '2 wk', summary: 'Expires in 2 weeks' }); } },
        { t: 'expsec', title: 'When it expires', body: '"In two weeks" sets the expiration. A full date such as May 16, 2027 works too.', html: function () { return card({ name: 'Greek yogurt', qty: '4', unit: '5 oz', loc: 'Fridge', chip: '2 wk', summary: 'Expires in 2 weeks' }); } },
        { t: 'save', tap: 1, title: 'Check it, then Save', body: 'Fix anything it got wrong, then tap Save.', html: function () { return card({ name: 'Greek yogurt', qty: '4', unit: '5 oz', loc: 'Fridge', chip: '2 wk', summary: 'Expires in 2 weeks' }); } }
      ] },
    { id: 'scan', title: 'Add by scanning', blurb: 'Photograph a barcode, then add the size of the container.',
      intro: 'A barcode photo fills in the product for you. The first time, you may need to add the size. Next time the app remembers it.',
      steps: [
        { t: 'cam', tap: 1, title: 'Tap the camera button', body: 'It sits next to + at the bottom of the list and starts a new purchase from a barcode.', html: function () { return list({ rows: BASE }); } },
        { t: 'vf', title: 'Photograph the barcode', body: 'Your phone camera opens. Fill the frame with the barcode and take the picture. You can also type the number, or use a Bluetooth or USB scanner.', html: function () { return camera(); } },
        { t: 'status', title: 'It looks the code up', body: 'The picture is read on the server. It takes a second or two.', html: function () { return card({ barcode: '0 12345 67890 5', status: 'Reading barcode…' }); } },
        { t: 'src', title: 'It fills in what it knows', body: 'The first time, the name comes from Open Food Facts, a free product database. The note says where it came from.', html: function () { return card({ barcode: '0 12345 67890 5', src: { a: 'Found on Open Food Facts', b: 'Goya' }, name: 'Black beans' }); } },
        { t: 'unit', title: 'Add the size of one can', body: 'No size came back, so type it into Unit: 15 oz. Unit is the size of each one, and Qty is how many.', html: function () { return card({ barcode: '0 12345 67890 5', src: { a: 'Found on Open Food Facts', b: 'Goya' }, name: 'Black beans', unit: '15 oz', unitCaret: 1 }); } },
        { t: 'qty', title: 'Size shows beside the count', body: 'Buying two cans reads as Qty 2 next to 15 oz. The size travels with the item from now on.', html: function () { return card({ barcode: '0 12345 67890 5', src: { a: 'Found on Open Food Facts', b: 'Goya' }, name: 'Black beans', qty: '2', unit: '15 oz' }); } },
        { t: 'where', title: 'Pick where it goes', body: 'Choose the location and, if it expires, roughly when. Then Save.', html: function () { return card({ barcode: '0 12345 67890 5', src: { a: 'Found on Open Food Facts', b: 'Goya' }, name: 'Black beans', qty: '2', unit: '15 oz', loc: 'Pantry', chip: '1 yr', summary: 'Expires in 1 year' }); } },
        { t: 'save', tap: 1, title: 'Tap Save', body: 'The app remembers this barcode for your household, with the name, size and location you chose.', html: function () { return card({ barcode: '0 12345 67890 5', src: { a: 'Found on Open Food Facts', b: 'Goya' }, name: 'Black beans', qty: '2', unit: '15 oz', loc: 'Pantry', chip: '1 yr', summary: 'Expires in 1 year' }); } },
        { t: 'src', title: 'Next time it is all there', body: 'Scan the same can again and the card says Bought before, with the name, size and location already filled in.', html: function () { return card({ barcode: '0 12345 67890 5', src: { a: 'Bought before', b: 'Goya' }, name: 'Black beans', qty: '2', unit: '15 oz', loc: 'Pantry' }); } }
      ] },
    { id: 'read-list', title: 'Look at the list', blurb: 'Read what you have and what needs using first.',
      intro: 'The main list answers one question: what do we have, and what should we use first?',
      steps: [
        { t: 'grp', title: 'Grouped by location', body: 'Each location is a heading. Tap a heading to fold that group away. By location / All items switches to one flat list.', html: function () { return list({ rows: [MILK(), EGGS, CHEDDAR, YOGURT] }); } },
        { t: 'milkmeta', title: 'When it expires', body: 'Each row says when: in 2 days, expires today, or 3 days ago. Anything due within 3 days turns yellow.', html: function () { return list({ rows: [MILK(), EGGS, CHEDDAR, YOGURT] }); } },
        { t: 'yogrow', title: 'Expired is red', body: 'Past its date, a row turns red so it stands out.', html: function () { return list({ rows: [MILK(), EGGS, CHEDDAR, YOGURT] }); } },
        { t: 'chipsoon', tap: 1, title: 'Show only what is due soon', body: 'The chips filter the list: All, Active, Expiring soon, Expired and Low stock. Tap Expiring soon.', html: function () { return list({ rows: [MILK(), EGGS, CHEDDAR, YOGURT] }); } },
        { t: 'milk', title: 'Just the urgent ones', body: 'Only items due within 3 days remain.', html: function () { return list({ chip: 'Expiring soon', rows: [MILK()] }); } },
        { t: 'chipexp', tap: 1, title: 'Or just what has expired', body: 'Tap Expired to see only the items past their date.', html: function () { return list({ chip: 'Expiring soon', rows: [MILK()] }); } },
        { t: 'yogrow', title: 'A quick clean-out list', body: 'The expired items are all here. Tap Active to see everything again.', html: function () { return list({ chip: 'Expired', rows: [YOGURT] }); } },
        { t: 'search', title: 'Search by name', body: 'Type in Search to find an item. Filters below it narrows by location or tag.', html: function () { return list({ search: 'egg', rows: [EGGS] }); } }
      ] },
    { id: 'use-up', title: 'Use things up', blurb: 'Take bottles, cans and boxes off the count as you use them.',
      intro: 'When you use something, tell the app so the list stays true. This example is a pantry stocked with 40 bottles of water.',
      steps: [
        { t: 'minus', tap: 1, title: 'Used one? Tap −', body: 'Each tap on − marks one as used. Tap it for a single bottle.', html: function () { return list({ group: 'Pantry', rows: [WATER({ n: 40 }), BEANS, PASTA] }); } },
        { t: 'waterqty', title: 'The count drops by one', body: '40 bottles becomes 39. Tapping − is quick for one or two, but slow for a case.', html: function () { return list({ group: 'Pantry', rows: [WATER({ n: 39 }), BEANS, PASTA] }); } },
        { t: 'more', title: 'Used a lot? Use the ⋯ button', body: 'Every item has a ⋯ button. It holds everything beyond the + and −: for many at once, start here.', html: function () { return list({ group: 'Pantry', rows: [WATER({ n: 39 }), BEANS, PASTA] }); } },
        { t: 'consumed', tap: 1, title: 'Choose Consumed', body: 'Use it when you ate or used the food. Throw out is for food that went bad, so your history shows what was wasted.', html: function () { return list({ group: 'Pantry', rows: [WATER({ n: 39, menu: menu(false, 'Consumed') }), BEANS, PASTA] }); } },
        { t: 'dlgin', title: 'Say how many', body: 'A box asks how many. Type 12 to take a case off the count. Leave the number to use them all.', html: function () { return dialog([WATER({ n: 39 }), BEANS, PASTA], 'How many "Bottled water" to mark as consumed? (39 on hand)', '12', 'Pantry'); } },
        { t: 'waterqty', title: 'The count matches', body: '39 bottles minus 12 leaves 27. When the last one is marked consumed, the item leaves the Active list.', html: function () { return list({ group: 'Pantry', rows: [WATER({ n: 27 }), BEANS, PASTA] }); } },
        { t: 'undo', tap: 1, title: 'Made a mistake? Undo', body: 'Open ⋯ again and choose Undo. It reverses your most recent change to that item, one step back.', html: function () { return list({ group: 'Pantry', rows: [WATER({ n: 27, menu: menu(true, 'Undo') }), BEANS, PASTA] }); } },
        { t: 'waterqty', title: 'Back where it was', body: 'The 12 are back, and the change is recorded in the item history.', html: function () { return list({ group: 'Pantry', rows: [WATER({ n: 39 }), BEANS, PASTA] }); } }
      ] },
    { id: 'fill-level', title: 'Use things by percent', blurb: 'For what you use a bit at a time: juice, dog food, a bag of flour.',
      intro: 'Some things are not used up one at a time. A carton of juice or a bin of dog food is easier to describe as a percentage left.',
      steps: [
        { t: 'ojqty', title: 'A count does not fit', body: 'Orange juice shows as 1 jug, but you drink it bit by bit. A count cannot show how much is left.', html: function () { return list({ rows: [OJ(), EGGS, CHEDDAR] }); } },
        { t: 'more', title: 'Open the ⋯ menu', body: 'Switching an item to percent starts from its ⋯ button.', html: function () { return list({ rows: [OJ(), EGGS, CHEDDAR] }); } },
        { t: 'track', tap: 1, title: 'Choose Track by fill level', body: 'This changes the item from a count to a percentage. Track by count in the same menu switches it back.', html: function () { return list({ rows: [OJ({ menu: menu(false, 'Track by fill level') }), EGGS, CHEDDAR] }); } },
        { t: 'dlgin', title: 'Say how full it is', body: 'A box asks roughly how full it is right now, from 0 to 100. Type 60 for a bit more than half.', html: function () { return dialog([OJ(), EGGS, CHEDDAR], 'Roughly how full is "Orange juice" right now? (0-100%)', '60'); } },
        { t: 'ojqty', title: 'Now it shows a percent', body: 'The row shows 60% and a bar that fills to match.', html: function () { return list({ rows: [OJ({ pct: 60 }), EGGS, CHEDDAR] }); } },
        { t: 'minus', tap: 1, title: 'Tap − to use some', body: 'Each tap on − takes off 10%. Tap + to add 10% back.', html: function () { return list({ rows: [OJ({ pct: 60 }), EGGS, CHEDDAR] }); } },
        { t: 'ojqty', title: '60% becomes 50%', body: 'Good for a glass or two. For a bigger change, set the percent directly.', html: function () { return list({ rows: [OJ({ pct: 50 }), EGGS, CHEDDAR] }); } },
        { t: 'qedit', title: 'Tap the percent to type it', body: 'Tap the number on the row, type what is left, for example 20, then press Done. One step instead of tapping − three times.', html: function () { return list({ rows: [OJ({ pct: 50, edit: '20' }), EGGS, CHEDDAR] }); } },
        { t: 'oj', title: 'Low stock shows up', body: 'The row now says 20%. Below 25% it is flagged Low. Tapping − at 10% or less finishes this carton.', html: function () { return list({ rows: [OJ({ pct: 20 }), EGGS, CHEDDAR] }); } }
      ] },
    { id: 'menu-actions', title: 'The ⋯ menu: throw out, edit, delete', blurb: 'Waste, fix a mistake, or remove an item.',
      intro: 'The ⋯ button on every row holds the actions that are not a simple tap on + or −. Here are the three you will use most besides Consumed.',
      steps: [
        { t: 'menu', title: 'Every action lives here', body: 'Consumed and Throw out use food up. Edit fixes the details. Track by fill level switches to percent. Buy again restocks, and Delete removes the item.', html: function () { return list({ rows: [BERRIES({ menu: menu(false) }), EGGS, CHEDDAR] }); } },
        { t: 'throwout', tap: 1, title: 'Food went bad? Throw out', body: 'These strawberries are past their date. Choose Throw out. If you have more than one it asks how many, and with one it just does it.', html: function () { return list({ rows: [BERRIES({ menu: menu(false, 'Throw out') }), EGGS, CHEDDAR] }); } },
        { t: 'grp', title: 'It leaves your active list', body: 'Thrown out and consumed are recorded differently, so your history can show what was wasted.', html: function () { return list({ rows: [EGGS, CHEDDAR], stats: '8 active · 1 expiring soon · 0 expired' }); } },
        { t: 'chipall', tap: 1, title: 'See it again with All', body: 'Tap All to include items that are used up or thrown out.', html: function () { return list({ rows: [EGGS, CHEDDAR], stats: '8 active · 1 expiring soon · 0 expired' }); } },
        { t: 'berries', title: 'Used-up items appear faded', body: 'The strawberries are still there, greyed out. Open ⋯ on one and choose Undo if you threw it out by mistake.', html: function () { return list({ chip: 'All', rows: [EGGS, CHEDDAR, BERRIES({ gone: 1 })] }); } },
        { t: 'edit', tap: 1, title: 'Wrong detail? Edit', body: 'Typo in the name, wrong location or expiration? Open ⋯ on the item and choose Edit.', html: function () { return list({ rows: [EGGS, CHEDDAR].map(function (r, i) { return i === 0 ? Object.assign({}, r, { ot: 'more', menu: menu(false, 'Edit') }) : r; }) }); } },
        { t: 'save', tap: 1, title: 'Change it and save', body: 'The same card opens, filled in and titled Edit item. Fix what is wrong, then tap Save changes.', html: function () { return card({ title: 'Edit item', saveLabel: 'Save changes', name: 'Eggs', qty: '12', unit: 'ct', loc: 'Fridge', summary: 'Expires in 19 days' }); } },
        { t: 'delete', tap: 1, title: 'Added by mistake? Delete', body: 'Delete is for entries that should never have been there. Open ⋯ and choose Delete.', html: function () { return list({ rows: [EGGS, CHEDDAR].map(function (r, i) { return i === 1 ? Object.assign({}, r, { ot: 'more', menu: menu(false, 'Delete') }) : r; }) }); } },
        { t: 'dlgok', title: 'Confirm it', body: 'A box asks you to be sure, since deleting removes the item from your list. If the food was wasted, use Throw out instead so it shows in your history.', html: function () { return confirmBox([EGGS, CHEDDAR], 'Delete "Cheddar block"?'); } }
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
    '<div class="tut-stage">' +
    '<div class="tut-now" aria-live="polite"><div class="tut-stepno" id="stepno"></div><b id="stepTitle"></b><span id="stepBody"></span></div>' +
    '<div class="tut-controls"><button type="button" id="prev">&larr; Back</button><button type="button" class="tut-play" id="play">Pause</button><button type="button" id="next">Next &rarr;</button></div>' +
    '<div class="tut-dots" id="dots"></div>' +
    '<div class="tut-phone"><div class="tut-screen" id="screen"><div class="tut-content" id="content"></div><div class="tut-ring" id="ring"></div><div class="tut-tap" id="tap"></div></div></div></div>' +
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
  nav.innerHTML = '<a href="' + (prevT ? 'tutorial.html?t=' + prevT.id : 'help.html#workflow') + '">&larr; ' + (prevT ? esc(prevT.title) : 'Workflow overview') + '</a>' +
    (nextT ? '<a href="tutorial.html?t=' + nextT.id + '">' + esc(nextT.title) + ' &rarr;</a>' : '<a href="help.html#workflow">Workflow overview &rarr;</a>');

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

  // No (or an unknown) tutorial: the overview on the quick start page lists them.
  function renderIndex() { location.replace('help.html#workflow'); }
})();
