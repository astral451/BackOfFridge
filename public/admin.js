(function () {
  function redirectToLogin() {
    window.location.href = 'login.html?next=admin.html';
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
    if (text !== undefined) e.textContent = text;
    return e;
  }

  function button(label, onClick) {
    var b = el('button', 'small', label);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  }

  function fail(err) { alert(err.message); }

  // A household dropdown that starts on "choose a household…" rather than
  // quietly preselecting one.
  function householdSelect(choices, label) {
    var select = el('select');
    select.setAttribute('aria-label', label);
    var placeholder = el('option', '', 'choose\u2026');
    placeholder.value = '';
    placeholder.disabled = true;
    placeholder.selected = true;
    select.appendChild(placeholder);
    choices.forEach(function (o) {
      var opt = el('option', '', o.name);
      opt.value = String(o.id);
      select.appendChild(opt);
    });
    return select;
  }

  function enableWhenChosen(select, btn) {
    btn.disabled = true;
    btn.title = 'Choose a household first';
    select.addEventListener('change', function () {
      btn.disabled = !select.value;
      btn.title = select.value ? '' : 'Choose a household first';
    });
  }


  // Resets someone's password and shows the new one once. The prompt makes
  // it easy to select and copy.
  function resetPassword(u) {
    if (!confirm('Reset the password for ' + u.username + '?\n\nTheir old password stops working and they are logged out everywhere. You will be shown the new one once.')) return;
    apiFetch('/admin/users/' + u.id + '/reset-password', { method: 'POST' }).then(function (r) {
      window.prompt('New password for ' + r.username + ' (shown only once; copy it now):', r.password);
    }).catch(fail);
  }

  var households = [];

  // ----- Pending accounts -----

  function renderPending(users) {
    document.getElementById('pendingCount').textContent = users.length ? '(' + users.length + ')' : '';
    var list = document.getElementById('pendingList');
    list.innerHTML = '';
    if (!users.length) {
      list.appendChild(el('p', 'settings-desc', 'Nobody is waiting.'));
      return;
    }
    users.forEach(function (u) {
      var row = el('div', 'manage-row admin-row');
      var info = el('div');
      info.appendChild(el('div', '', u.username));
      info.appendChild(el('div', 'manage-count', 'signed up ' + u.createdAt + ' UTC'));
      row.appendChild(info);

      var controls = el('div', 'admin-controls');
      var select = el('select');
      households.forEach(function (h) {
        var opt = el('option', '', 'Add to ' + h.name);
        opt.value = String(h.id);
        select.appendChild(opt);
      });
      var newOpt = el('option', '', 'New household...');
      newOpt.value = 'new';
      select.appendChild(newOpt);
      var newName = el('input');
      newName.type = 'text';
      newName.placeholder = 'New household name';
      newName.className = households.length ? 'hidden' : '';
      select.addEventListener('change', function () {
        newName.classList.toggle('hidden', select.value !== 'new');
      });
      controls.appendChild(select);
      controls.appendChild(newName);

      controls.appendChild(button('Approve', function () {
        var body = select.value === 'new'
          ? { newHouseholdName: newName.value.trim() }
          : { householdId: Number(select.value) };
        if (select.value === 'new' && !body.newHouseholdName) {
          alert('Name the new household first.');
          return;
        }
        apiFetch('/admin/users/' + u.id + '/approve', { method: 'POST', body: JSON.stringify(body) })
          .then(refresh).catch(fail);
      }));
      controls.appendChild(button('Reject', function () {
        if (!confirm('Reject "' + u.username + '"? They won\'t be able to log in.')) return;
        apiFetch('/admin/users/' + u.id + '/reject', { method: 'POST' }).then(refresh).catch(fail);
      }));
      row.appendChild(controls);
      list.appendChild(row);
    });
  }

  // ----- New-household codes -----

  function renderCodes(codes) {
    var list = document.getElementById('codesList');
    list.innerHTML = '';
    codes.forEach(function (c) {
      var row = el('div', 'manage-row');
      var info = el('div');
      info.appendChild(el('div', 'code-text', c.code));
      var detail = c.usedAt
        ? 'used by ' + (c.usedBy || '?') + ' to start "' + (c.householdName || '?') + '"'
        : 'unused' + (c.note ? ' · for ' + c.note : '');
      if (c.usedAt && c.note) detail += ' · for ' + c.note;
      info.appendChild(el('div', 'manage-count', detail));
      row.appendChild(info);
      if (!c.usedAt) {
        row.appendChild(button('Revoke', function () {
          if (!confirm('Revoke code ' + c.code + '?')) return;
          apiFetch('/admin/codes/' + encodeURIComponent(c.code), { method: 'DELETE' }).then(refresh).catch(fail);
        }));
      } else {
        row.classList.add('used');
      }
      list.appendChild(row);
    });
  }

  document.getElementById('codeForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var note = document.getElementById('codeNote');
    apiFetch('/admin/codes', { method: 'POST', body: JSON.stringify({ note: note.value }) })
      .then(function () { note.value = ''; refresh(); })
      .catch(fail);
  });

  // ----- Households -----

  function renderHouseholds(list) {
    var container = document.getElementById('householdsList');
    container.innerHTML = '';
    list.forEach(function (h) {
      var row = el('div', 'manage-row');
      var info = el('div');
      info.appendChild(el('div', '', h.name));
      info.appendChild(el('div', 'manage-count',
        h.memberCount + ' member' + (h.memberCount === 1 ? '' : 's') + ' · ' +
        h.itemCount + ' item' + (h.itemCount === 1 ? '' : 's') + ' · invite code ' + h.inviteCode));
      row.appendChild(info);
      container.appendChild(row);

      h.members.forEach(function (m) {
        container.appendChild(memberRow(h, m, list));
      });
    });
  }

  // One member of a household: move them to another household, or remove
  // them (back to waiting for approval).
  function memberRow(h, m, list) {
    var row = el('div', 'manage-row admin-row member-row');
    row.appendChild(el('div', '', m.username));
    var controls = el('div', 'admin-controls');

    var others = list.filter(function (o) { return o.id !== h.id; });
    if (others.length) {
      // Reads as "Move to [household ▾]": the button first, then the choice.
      // Nothing is chosen until someone picks, and the button stays off
      // until they do.
      var select = householdSelect(others, 'Household to move ' + m.username + ' to');
      var moveBtn = button('Move to', function () {
        var target = others.filter(function (o) { return String(o.id) === select.value; })[0];
        if (!confirm('Move ' + m.username + ' from "' + h.name + '" to "' + target.name + '"?\n\n' +
          'Items they added stay with "' + h.name + '". Its invite code is replaced so they can\'t use it to rejoin; everyone else in it stays logged in and unaffected.')) return;
        apiFetch('/admin/users/' + m.id + '/move', { method: 'POST', body: JSON.stringify({ householdId: target.id }) })
          .then(refresh).catch(fail);
      });
      enableWhenChosen(select, moveBtn);
      controls.appendChild(moveBtn);
      controls.appendChild(select);
    }

    controls.appendChild(button('Reset password', function () { resetPassword(m); }));
    controls.appendChild(button('Remove', function () {
      if (!confirm('Remove ' + m.username + ' from "' + h.name + '"?\n\n' +
        'They go back to waiting for approval. "' + h.name + '"\'s invite code is replaced so they can\'t use it to rejoin; everyone else in it stays logged in and unaffected.')) return;
      apiFetch('/admin/users/' + m.id + '/remove', { method: 'POST' }).then(refresh).catch(fail);
    }));
    row.appendChild(controls);
    return row;
  }

  function minutesText(seconds) {
    var m = Math.ceil(seconds / 60);
    return m <= 1 ? 'under a minute' : m + ' minutes';
  }

  function scopeText(item) {
    var who = item.scope.indexOf('login') === 0 ? (item.scope === 'login_ip' ? 'logins to any username' : 'logins as "' + item.label + '"')
      : item.scope === 'code_ip' ? 'invite codes'
      : item.scope === 'password_user' ? 'password changes for "' + item.label + '"'
      : item.scope === 'signup_made' ? 'new accounts'
      : 'signups';
    return who + ' from ' + item.ip;
  }

  function renderSecurity(sec) {
    var locked = document.getElementById('lockedList');
    locked.textContent = '';
    document.getElementById('lockCount').textContent = sec.locked.length ? '(' + sec.locked.length + ' paused)' : '';
    if (!sec.locked.length) locked.appendChild(el('p', 'settings-desc', 'Nobody is paused right now.'));
    sec.locked.forEach(function (l) {
      var row = el('div', 'manage-row');
      row.appendChild(el('span', null, scopeText(l) + ': paused for ' + minutesText(l.retryAfter) + ' more'));
      row.appendChild(button('Unlock', function () {
        apiFetch('/admin/security/unlock', { method: 'POST', body: JSON.stringify({ key: l.key }) })
          .then(refreshSecurity).catch(fail);
      }));
      locked.appendChild(row);
    });

    var watching = document.getElementById('watchingList');
    watching.textContent = '';
    if (!sec.watching.length) watching.appendChild(el('p', 'settings-desc', 'None.'));
    sec.watching.forEach(function (w) {
      watching.appendChild(el('p', 'settings-desc', scopeText(w) + ': ' + w.fails + ' failed so far (last ' + new Date(w.lastAttempt).toLocaleTimeString() + ')'));
    });

    var pw = document.getElementById('passwordList');
    pw.textContent = '';
    var labels = {
      ok: 'meets the rules',
      review: 'old password, asked to change by ',
      required: 'old password, must change at next login',
      unchecked: 'not checked yet (hasn\'t logged in since the rules changed)'
    };
    sec.passwords.forEach(function (p) {
      var text = p.username + (p.isAdmin ? ' (admin)' : '') + ': ' + labels[p.state];
      if (p.state === 'review' && p.deadline) text += new Date(p.deadline).toLocaleDateString();
      var line = el('p', p.state === 'required' ? 'settings-desc auth-error' : 'settings-desc', text);
      pw.appendChild(line);
    });
  }

  function refreshSecurity() {
    return apiFetch('/admin/security').then(renderSecurity);
  }

  function ago(seconds) {
    if (seconds < 60) return seconds + ' s ago';
    var minutes = Math.round(seconds / 60);
    if (minutes < 60) return minutes + ' min ago';
    var hours = Math.round(minutes / 60);
    if (hours < 48) return hours + ' h ago';
    return Math.round(hours / 24) + ' days ago';
  }

  var me = null;

  // Who's online now, and when everyone was last active.
  function renderActivity(a) {
    var others = a.online.filter(function (p) { return p.username !== me.username; });
    document.getElementById('activityOnline').textContent = others.length
      ? 'Online now: ' + others.map(function (p) { return p.username; }).join(', ') + '.'
      : 'Nobody else is online now. A good time to update.';
    var list = document.getElementById('activityList');
    list.textContent = '';
    a.people.forEach(function (p) {
      var row = el('div', 'manage-row');
      row.appendChild(el('span', null, p.username + (p.username === me.username ? ' (you)' : '')));
      row.appendChild(el('span', 'stats', ago(p.secondsAgo)));
      list.appendChild(row);
    });
  }

  function refresh() {
    return apiFetch('/admin/households').then(function (list) {
      households = list;
      renderHouseholds(list);
      return Promise.all([apiFetch('/admin/pending'), apiFetch('/admin/codes')]);
    }).then(function (results) {
      renderPending(results[0]);
      renderCodes(results[1]);
      return apiFetch('/admin/activity');
    }).then(renderActivity).then(refreshSecurity).catch(fail);
  }

  document.getElementById('logoutBtn').addEventListener('click', function () {
    fetch('/api/auth/logout', { method: 'POST' }).then(redirectToLogin);
  });

  fetch('/api/auth/me').then(function (res) {
    if (!res.ok) {
      redirectToLogin();
      return null;
    }
    return res.json();
  }).then(function (user) {
    me = user;
    if (!me) return;
    if (!me.isAdmin) {
      window.location.href = me.status === 'pending' ? 'pending.html' : 'index.html';
      return;
    }
    document.getElementById('whoami').textContent = 'Signed in as ' + me.username;
    if (me.household) document.getElementById('inventoryLink').classList.remove('hidden');
    refresh();
  });
})();
