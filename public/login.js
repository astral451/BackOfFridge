(function () {
  function showError(message) {
    var el = document.getElementById('authError');
    el.textContent = message;
    el.classList.remove('hidden');
  }

  function clearError() {
    document.getElementById('authError').classList.add('hidden');
  }

  // The password rules' plain-English hint comes from the server, so the
  // wording lives in one place.
  fetch('/api/auth/password-policy').then(function (r) { return r.json(); }).then(function (policy) {
    Array.prototype.forEach.call(document.querySelectorAll('.password-hint'), function (el) {
      el.textContent = policy.hint;
    });
  }).catch(function () {});

  // Errors from the server, with how many tries are left once it's close to
  // a pause.
  function errorText(body, fallback) {
    var text = body.error || fallback;
    if (typeof body.attemptsLeft === 'number') {
      text += ' (' + body.attemptsLeft + (body.attemptsLeft === 1 ? ' try' : ' tries') + ' left before a 15-minute pause)';
    }
    return text;
  }

  // Where to go once logged in: a pending account to the waiting page, the
  // admin account (no household) to the admin page, everyone else to where
  // they were heading.
  function afterAuth(me) {
    if (me.status === 'pending') {
      window.location.href = 'pending.html';
    } else if (me.isAdmin && !me.household) {
      window.location.href = 'admin.html';
    } else {
      var params = new URLSearchParams(window.location.search);
      window.location.href = params.get('next') || 'index.html';
    }
  }

  // As an invite code is typed, say what it does: join a named household,
  // or create a new one (which then needs a name).
  var codeInput = document.getElementById('signup-code');
  var codeInfo = document.getElementById('codeInfo');
  var householdInput = document.getElementById('signup-household');
  var codeKind = null;

  function normalizedCode() {
    return codeInput.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
  }

  function showCodeInfo(text, isError) {
    codeInfo.textContent = text;
    codeInfo.classList.toggle('auth-error', !!isError);
    codeInfo.classList.toggle('hidden', !text);
  }

  function checkCode() {
    var code = normalizedCode();
    document.getElementById('noCodeHint').classList.toggle('hidden', code.length > 0);
    codeKind = null;
    householdInput.classList.add('hidden');
    if (code.length < 8) {
      showCodeInfo(code.length ? 'Invite codes are 8 letters and numbers.' : '', false);
      return;
    }
    fetch('/api/auth/check-code', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: code }),
    }).then(function (res) {
      return res.json().then(function (body) { return { ok: res.ok, body: body }; });
    }).then(function (r) {
      if (code !== normalizedCode()) return; // typed on since
      if (!r.ok) {
        showCodeInfo(r.body.error || 'invite code not recognised', true);
        return;
      }
      codeKind = r.body.type;
      if (codeKind === 'join') {
        showCodeInfo('You\'ll join "' + r.body.householdName + '".', false);
      } else {
        showCodeInfo('This code starts a new household. What should it be called?', false);
        householdInput.classList.remove('hidden');
      }
    });
  }

  codeInput.addEventListener('input', checkCode);

  document.getElementById('showSignup').addEventListener('click', function (e) {
    e.preventDefault();
    document.getElementById('loginPane').classList.add('hidden');
    document.getElementById('signupPane').classList.remove('hidden');
    var intro = document.getElementById('introVideo');
    if (!intro.getAttribute('src')) intro.setAttribute('src', intro.getAttribute('data-src'));
    clearError();
  });

  document.getElementById('showLogin').addEventListener('click', function (e) {
    e.preventDefault();
    document.getElementById('signupPane').classList.add('hidden');
    document.getElementById('loginPane').classList.remove('hidden');
    clearError();
  });

  // An account whose password predates the stronger rules is asked to pick a
  // new one: gently for 30 days (it can be skipped), then required. The old
  // password is still in hand from the login form, so it's reused as the
  // "current password" for the change.
  var reviewMe = null;
  var reviewOldPassword = '';

  function formatDate(iso) {
    return new Date(iso).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' });
  }

  function showReview(me, oldPassword) {
    reviewMe = me;
    reviewOldPassword = oldPassword;
    var notice = me.passwordNotice;
    document.getElementById('loginPane').classList.add('hidden');
    document.getElementById('signupPane').classList.add('hidden');
    document.getElementById('reviewPane').classList.remove('hidden');
    document.getElementById('reviewMsg').textContent = notice.mustChange
      ? 'Your password needs to be changed before you continue. It was set before we tightened the rules ' +
        '(now at least 10 characters, and not a common password).'
      : 'Your password was set before we tightened the rules (now at least 10 characters, and not a common ' +
        'password). Please choose a stronger one; it only takes a moment. You can skip this for now, but from ' +
        formatDate(notice.deadline) + ' a new password will be required to keep using BackOfFridge.';
    document.getElementById('reviewLaterBtn').classList.toggle('hidden', notice.mustChange);
  }

  document.getElementById('reviewChangeBtn').addEventListener('click', function () {
    document.getElementById('reviewForm').classList.remove('hidden');
    document.getElementById('reviewChangeBtn').classList.add('hidden');
    document.getElementById('review-new').focus();
  });

  document.getElementById('reviewLaterBtn').addEventListener('click', function () {
    reviewOldPassword = '';
    afterAuth(reviewMe);
  });

  document.getElementById('reviewForm').addEventListener('submit', function (e) {
    e.preventDefault();
    clearError();
    var next = document.getElementById('review-new').value;
    if (next !== document.getElementById('review-confirm').value) {
      showError('The two new passwords don\'t match.');
      return;
    }
    fetch('/api/auth/change-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentPassword: reviewOldPassword, newPassword: next }),
    }).then(function (res) {
      if (!res.ok) return res.json().then(function (b) { throw new Error(errorText(b, 'could not change the password')); });
      reviewOldPassword = '';
      afterAuth(reviewMe);
    }).catch(function (err) { showError(err.message); });
  });

  document.getElementById('loginBtn').addEventListener('click', function () {
    clearError();
    var typedPassword = document.getElementById('login-password').value;
    fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: document.getElementById('login-username').value,
        password: document.getElementById('login-password').value,
      }),
    }).then(function (res) {
      if (!res.ok) return res.json().then(function (b) { throw new Error(errorText(b, 'login failed')); });
      return res.json();
    }).then(function (me) {
      if (me.passwordNotice) showReview(me, typedPassword);
      else afterAuth(me);
    }).catch(function (err) { showError(err.message); });
  });

  document.getElementById('signupBtn').addEventListener('click', function () {
    clearError();
    fetch('/api/auth/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: document.getElementById('signup-username').value,
        password: document.getElementById('signup-password').value,
        code: normalizedCode(),
        householdName: codeKind === 'new_household' ? householdInput.value : '',
      }),
    }).then(function (res) {
      if (!res.ok) return res.json().then(function (b) { throw new Error(errorText(b, 'signup failed')); });
      return res.json();
    }).then(afterAuth).catch(function (err) { showError(err.message); });
  });
})();
