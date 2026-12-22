(function () {
  function redirectToLogin() {
    window.location.href = 'login.html?next=' + encodeURIComponent(window.location.pathname.split('/').pop());
  }

  // Pages here show household data. A pending account goes to the waiting
  // page instead, and the admin account (no household) to the admin page.
  // Takes either /api/auth/me's user or a 403 body's { reason }.
  function redirectIfNoHousehold(info) {
    if (info.status === 'pending' || info.reason === 'pending') {
      window.location.href = 'pending.html';
      return true;
    }
    if ((info.isAdmin && !info.household) || info.reason === 'admin') {
      window.location.href = 'admin.html';
      return true;
    }
    return false;
  }

  function apiFetch(path, opts) {
    opts = opts || {};
    opts.headers = Object.assign({}, opts.headers, { 'Content-Type': 'application/json' });
    return fetch('/api' + path, opts).then(function (res) {
      if (res.status === 401) {
        redirectToLogin();
        throw new Error('not logged in');
      }
      if (!res.ok) {
        return res.json().then(function (body) {
          // Leaving the page: settle nothing, so no error alert flashes first.
          if (res.status === 403 && redirectIfNoHousehold(body)) return new Promise(function () {});
          throw new Error(body.error || 'request failed');
        });
      }
      if (res.status === 204) return null;
      return res.json();
    });
  }

  function loadWhoAmI() {
    fetch('/api/auth/me').then(function (res) {
      if (!res.ok) {
        redirectToLogin();
        return null;
      }
      return res.json();
    }).then(function (me) {
      if (!me || redirectIfNoHousehold(me)) return;
      document.getElementById('whoami').textContent = 'Signed in as ' + me.username;
      showHousehold(me);
      if (me.passwordNotice) {
        var review = document.getElementById('passwordReview');
        review.textContent = 'Your password was set before the stronger rules. Please change it; from ' +
          new Date(me.passwordNotice.deadline).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' }) +
          ' a new password will be required.';
        review.classList.remove('hidden');
      }
    });
  }

  document.getElementById('logoutBtn').addEventListener('click', function () {
    fetch('/api/auth/logout', { method: 'POST' }).then(redirectToLogin);
  });

  function renderHousehold(h) {
    document.getElementById('householdName').textContent = h.name;
    document.getElementById('inviteCode').textContent = h.inviteCode;
    document.getElementById('householdMembers').textContent = 'Members: ' + h.members.join(', ');
    document.getElementById('householdSection').classList.remove('hidden');
  }

  function showHousehold(me) {
    if (me.isAdmin) document.getElementById('adminSection').classList.remove('hidden');
    if (!me.household) return;
    apiFetch('/household').then(renderHousehold).catch(function (err) { alert(err.message); });
  }

  // Rename in place: the name swaps for a text box, Save or Cancel swaps it
  // back.
  var renameForm = document.getElementById('renameForm');
  var renameInput = document.getElementById('renameInput');
  function showRename(open) {
    renameForm.classList.toggle('hidden', !open);
    document.querySelector('.household-title').classList.toggle('hidden', open);
    if (open) {
      renameInput.value = document.getElementById('householdName').textContent;
      renameInput.focus();
    }
  }
  document.getElementById('renameHouseholdBtn').addEventListener('click', function () { showRename(true); });
  document.getElementById('renameCancel').addEventListener('click', function () { showRename(false); });
  renameForm.addEventListener('submit', function (e) {
    e.preventDefault();
    var name = renameInput.value.trim();
    if (!name) return;
    apiFetch('/household', { method: 'PATCH', body: JSON.stringify({ name: name }) })
      .then(function (h) {
        renderHousehold(h);
        showRename(false);
      })
      .catch(function (err) { alert(err.message); });
  });

  document.getElementById('regenerateCodeBtn').addEventListener('click', function () {
    if (!confirm('Make a new invite code? The current one will stop working.')) return;
    apiFetch('/household/invite-code', { method: 'POST' })
      .then(renderHousehold)
      .catch(function (err) { alert(err.message); });
  });

  // Per-browser preference (localStorage, not synced across devices) - the
  // same key the inline no-flash snippet at the top of every page's <head>
  // reads before the stylesheet loads. "Auto" means no stored value at
  // all, so the prefers-color-scheme rules in styles.css decide.
  var THEME_KEY = 'theme';

  function currentTheme() {
    try {
      var t = localStorage.getItem(THEME_KEY);
      return (t === 'light' || t === 'dark') ? t : 'auto';
    } catch (e) {
      return 'auto';
    }
  }

  function applyTheme(theme) {
    if (theme === 'light' || theme === 'dark') {
      document.documentElement.setAttribute('data-theme', theme);
    } else {
      document.documentElement.removeAttribute('data-theme');
    }
  }

  function renderActiveChip(theme) {
    document.querySelectorAll('#themeChips .chip').forEach(function (chip) {
      chip.classList.toggle('active', chip.getAttribute('data-theme') === theme);
    });
  }

  document.querySelectorAll('#themeChips .chip').forEach(function (chip) {
    chip.addEventListener('click', function () {
      var theme = chip.getAttribute('data-theme');
      try {
        if (theme === 'auto') localStorage.removeItem(THEME_KEY);
        else localStorage.setItem(THEME_KEY, theme);
      } catch (e) {}
      applyTheme(theme);
      renderActiveChip(theme);
    });
  });

  // ----- Change password -----

  var pwForm = document.getElementById('passwordForm');
  var pwBtn = document.getElementById('changePasswordBtn');
  var pwMsg = document.getElementById('passwordMsg');

  function closePasswordForm() {
    pwForm.reset();
    pwForm.classList.add('hidden');
    pwBtn.classList.remove('hidden');
  }

  pwBtn.addEventListener('click', function () {
    pwBtn.classList.add('hidden');
    pwForm.classList.remove('hidden');
    document.getElementById('currentPassword').focus();
  });
  document.getElementById('passwordCancel').addEventListener('click', closePasswordForm);

  pwForm.addEventListener('submit', function (e) {
    e.preventDefault();
    var next = document.getElementById('newPassword').value;
    if (next !== document.getElementById('confirmPassword').value) {
      alert('The two new passwords don\'t match.');
      return;
    }
    apiFetch('/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword: document.getElementById('currentPassword').value, newPassword: next })
    }).then(function () {
      closePasswordForm();
      pwMsg.textContent = 'Password changed. Your other devices have been logged out.';
      document.getElementById('passwordReview').classList.add('hidden');
    }).catch(function (err) { alert(err.message); });
  });

  fetch('/api/auth/password-policy').then(function (r) { return r.json(); }).then(function (policy) {
    Array.prototype.forEach.call(document.querySelectorAll('.password-hint'), function (el) {
      el.textContent = policy.hint;
    });
  }).catch(function () {});

  renderActiveChip(currentTheme());
  loadWhoAmI();
})();
