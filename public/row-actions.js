// How a row's actions are opened, shared by the main list, Settings and Help.
// Each person picks one of these; it's saved to their account and cached in
// this browser so the list doesn't change shape a moment after it loads.
(function () {
  var MODES = {
    tap: {
      name: 'Tap',
      blurb: 'Tap a row and the buttons open under it.',
      steps: ['Tap an item.', 'Tap Consumed, Throw out, Buy or Edit.', 'Tap the item again to close.'],
    },
    swipe: {
      name: 'Swipe',
      blurb: 'Swipe a row for buttons, or tap the arrow.',
      steps: ['Swipe right for Consumed or Throw out.', 'Swipe left for Buy or Edit.', 'Or tap the ⌄ arrow to see them all.'],
    },
    sheet: {
      name: 'Sheet',
      blurb: 'Tap a row and big buttons rise from the bottom.',
      steps: ['Tap an item.', 'Choose a button in the panel at the bottom.', 'Tap Cancel to close.'],
    },
  };
  var DEFAULT_MODE = 'swipe';
  var KEY = 'rowActions';

  function cached() {
    try {
      var v = localStorage.getItem(KEY);
      return MODES[v] ? v : DEFAULT_MODE;
    } catch (e) {
      return DEFAULT_MODE;
    }
  }
  function cache(mode) {
    try { localStorage.setItem(KEY, mode); } catch (e) {}
  }

  // A small looping picture of one way of working (styles.css, .ra-art).
  function art(mode) {
    var box = document.createElement('span');
    box.className = 'ra-art ra-' + mode;
    box.setAttribute('aria-hidden', 'true');
    function add(cls, style, parent) {
      var el = document.createElement('i');
      el.className = cls;
      if (style) el.style.cssText = style;
      (parent || box).appendChild(el);
      return el;
    }
    if (mode === 'swipe') {
      add('u ok', 'left:8px');
      add('u bad', 'left:25px');
      add('u buy', 'left:68px');
      add('u edit', 'left:85px');
    }
    add('r one');
    if (mode === 'tap') {
      [9, 33, 57, 81].forEach(function (x) { add('k', 'left:' + x + 'px'); });
    } else {
      add('r', 'top:52px');
    }
    add('dot');
    if (mode === 'sheet') {
      var panel = add('panel');
      [[8, 8], [58, 8], [8, 24], [58, 24]].forEach(function (p) {
        add('', 'left:' + p[0] + 'px;top:' + p[1] + 'px', panel);
      });
    }
    return box;
  }

  // Lets `row` be dragged sideways to uncover the buttons in `under`
  // (.row-under-left shows on a right swipe, .row-under-right on a left
  // one). A swipe only uncovers: nothing happens until a button is tapped.
  // One row is open at a time.
  var closeOpen = null;
  var BUTTON_WIDTH = 80;
  function swipeable(row, under) {
    var left = under.querySelector('.row-under-left');
    var right = under.querySelector('.row-under-right');
    var x0, y0, dx = 0, base = 0, state = null;

    function move(x, settle) {
      row.classList.toggle('settle', !!settle);
      row.style.transform = x ? 'translateX(' + x + 'px)' : '';
      if (x) {
        under.hidden = false;
        left.hidden = x < 0;
        right.hidden = x > 0;
      } else {
        under.hidden = true;
      }
    }
    function close() {
      base = 0;
      move(0, true);
      if (closeOpen === close) closeOpen = null;
    }

    row.addEventListener('pointerdown', function (e) {
      if (e.target.closest('button, input, .qty-val')) return;
      if (e.button) return;
      x0 = e.clientX;
      y0 = e.clientY;
      dx = base;
      state = 'wait';
    });
    row.addEventListener('pointermove', function (e) {
      if (!state) return;
      var mx = e.clientX - x0;
      var my = e.clientY - y0;
      if (state === 'wait') {
        // Mostly up or down is a scroll, not a swipe.
        if (Math.abs(mx) < 10 && Math.abs(my) < 10) return;
        if (Math.abs(my) > Math.abs(mx)) { state = null; return; }
        state = 'drag';
        row.setPointerCapture(e.pointerId);
        if (closeOpen && closeOpen !== close) closeOpen();
      }
      var max = Math.max(0, left.children.length) * BUTTON_WIDTH;
      var min = -right.children.length * BUTTON_WIDTH;
      dx = Math.max(min, Math.min(max, base + mx));
      move(dx);
    });
    row.addEventListener('pointerup', function (e) {
      if (state === 'drag') {
        if (dx > 50) base = left.children.length * BUTTON_WIDTH;
        else if (dx < -50) base = -right.children.length * BUTTON_WIDTH;
        else base = 0;
        move(base, true);
        closeOpen = base ? close : null;
      } else if (state === 'wait' && base && !e.target.closest('button, .stepper-wrap')) {
        close();
      }
      state = null;
    });
    row.addEventListener('pointercancel', function () {
      state = null;
      move(base, true);
    });
  }

  window.RowActions = {
    MODES: MODES,
    cached: cached,
    cache: cache,
    art: art,
    swipeable: swipeable,
  };
})();
