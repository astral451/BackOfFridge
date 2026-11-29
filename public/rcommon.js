// Shared by the recipe pages: API calls with the login redirect, the
// signed-in name and log out, and small helpers.
(function () {
  function redirectToLogin() {
    window.location.href = 'login.html?next=' + encodeURIComponent(window.location.pathname.split('/').pop() + window.location.search);
  }
  function redirectIfNoHousehold(info) {
    if (info.status === 'pending' || info.reason === 'pending') { window.location.href = 'pending.html'; return true; }
    if ((info.isAdmin && !info.household) || info.reason === 'admin') { window.location.href = 'admin.html'; return true; }
    return false;
  }
  function apiFetch(path, opts) {
    opts = opts || {};
    opts.headers = Object.assign({ 'Content-Type': 'application/json' }, opts.headers);
    return fetch('/api' + path, opts).then(function (res) {
      if (res.status === 401) { redirectToLogin(); throw new Error('not logged in'); }
      if (!res.ok) {
        return res.json().then(function (body) {
          if (res.status === 403 && redirectIfNoHousehold(body)) return new Promise(function () {});
          throw new Error(body.error || 'request failed');
        });
      }
      if (res.status === 204) return null;
      return res.json();
    });
  }
  function el(tag, className, text) {
    var e = document.createElement(tag);
    if (className) e.className = className;
    if (text != null) e.textContent = text;
    return e;
  }
  // "1 1/2" -> 1.5, "1/3" -> 0.333, "2.5" -> 2.5; NaN when it isn't a number.
  function parseNumber(t) {
    t = String(t).trim();
    var m = t.match(/^(\d+)\s+(\d+)\s*\/\s*(\d+)$/);
    if (m) return parseInt(m[1], 10) + parseInt(m[2], 10) / parseInt(m[3], 10);
    m = t.match(/^(\d+)\s*\/\s*(\d+)$/);
    if (m) return parseInt(m[1], 10) / parseInt(m[2], 10);
    return /^(\d+\.?\d*|\.\d+)$/.test(t) ? parseFloat(t) : NaN;
  }
  // "4", "1/2", "4-6", "4 to 6" -> { min, max }; '' -> both null; null if unreadable.
  function parseAmount(text) {
    text = String(text || '').trim();
    if (!text) return { min: null, max: null };
    var parts = text.split(/\s*(?:-|–|to)\s*/);
    if (parts.length === 1) {
      var n = parseNumber(parts[0]);
      return isNaN(n) ? null : { min: n, max: n };
    }
    if (parts.length === 2) {
      var a = parseNumber(parts[0]);
      var b = parseNumber(parts[1]);
      return isNaN(a) || isNaN(b) || b < a ? null : { min: a, max: b };
    }
    return null;
  }
  var FRACS = [[1 / 8, '1/8'], [1 / 4, '1/4'], [1 / 3, '1/3'], [3 / 8, '3/8'], [1 / 2, '1/2'], [5 / 8, '5/8'], [2 / 3, '2/3'], [3 / 4, '3/4'], [7 / 8, '7/8']];
  function fmt(n) {
    if (n == null || !isFinite(n)) return '';
    var whole = Math.floor(n + 1e-9);
    var frac = n - whole;
    if (frac < 0.02) return String(whole);
    if (frac > 0.98) return String(whole + 1);
    for (var i = 0; i < FRACS.length; i++) {
      if (Math.abs(frac - FRACS[i][0]) < 0.02) return whole ? whole + ' ' + FRACS[i][1] : FRACS[i][1];
    }
    return String(Math.round(n * 100) / 100);
  }
  function start(onReady) {
    apiFetch('/auth/me').then(function (me) {
      if (redirectIfNoHousehold(me)) return;
      var who = document.getElementById('whoami');
      if (who) who.textContent = 'Signed in as ' + me.username;
      onReady(me);
    }).catch(function () {});
    var out = document.getElementById('logoutBtn');
    if (out) out.addEventListener('click', function () {
      apiFetch('/auth/logout', { method: 'POST' }).then(redirectToLogin).catch(redirectToLogin);
    });
  }
  window.rc = { apiFetch: apiFetch, el: el, parseAmount: parseAmount, fmt: fmt, start: start };
})();
