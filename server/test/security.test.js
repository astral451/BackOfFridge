// The login timer, the password rules, and the 30-day review of old passwords.
// Run from server/: npm test
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bof-sec-'));
process.env.DB_PATH = path.join(dir, 'inventory.db');
process.env.LOG_PATH = path.join(dir, 'app.log');

const app = require('../src/index');
const db = require('../src/db');
const auth = require('../src/auth');
const throttle = require('../src/throttle');
const { checkPassword } = require('../src/passwordPolicy');

const GOOD = 'green kettle sings loudly';
let server, base, now;

before(async () => {
  db.prepare("INSERT INTO households (id, name, invite_code) VALUES (1, 'Home', 'ABCDEFGH')").run();
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  throttle.setClock();
  server.close();
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

beforeEach(() => {
  now = 1_800_000_000_000;
  throttle.setClock(() => now);
  db.prepare('DELETE FROM auth_throttle').run();
});

// Each request pretends to come from a different visitor via the header the
// Cloudflare tunnel adds (believed because the test connects from loopback).
async function call(method, url, body, { ip = '203.0.113.1', cookie } = {}) {
  const res = await fetch(base + url, {
    method,
    headers: Object.assign({ 'Content-Type': 'application/json', 'CF-Connecting-IP': ip }, cookie ? { Cookie: cookie } : {}),
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers };
}

function addUser(username, password, extra = {}) {
  const id = db.prepare(`
    INSERT INTO users (username, password_hash, household_id, status, is_admin, password_ok, password_review_deadline)
    VALUES (?, ?, ?, 'active', ?, ?, ?)
  `).run(username, auth.hashPassword(password), extra.admin ? null : 1, extra.admin ? 1 : 0,
    extra.passwordOk === undefined ? null : extra.passwordOk, extra.deadline || null).lastInsertRowid;
  return id;
}

// --- Password rules -----------------------------------------------------------

test('password rules: length, common passwords, username, spaces and symbols', () => {
  assert.match(checkPassword('short1'), /at least 10/);
  assert.match(checkPassword('Password123'), /too common/);
  assert.match(checkPassword('p@ssw0rd!!'), /too common/);
  assert.match(checkPassword('1234567890'), /only numbers/);
  assert.match(checkPassword('qwertyuiop'), /sequence/);
  assert.match(checkPassword('aaaaaaaaaaaa'), /variety/);
  assert.match(checkPassword(' leading space here'), /start or end/);
  assert.match(checkPassword('x'.repeat(73)), /at most 72/);
  assert.match(checkPassword('my sam secret!', { username: 'sam' }), /username/);
  // No composition rules: spaces, dashes, underscores and plain lowercase are all fine.
  for (const ok of [GOOD, 'correct-horse_battery', 'alllowercaseletters', 'ünïcödé wörds hëre', 'q7w3e9r2'.repeat(9)]) {
    assert.strictEqual(checkPassword(ok, { username: 'sam' }), null, ok);
  }
});

test('GET /api/auth/password-policy needs no login and states the rules', async () => {
  const r = await call('GET', '/api/auth/password-policy');
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.minLength, 10);
  assert.match(r.body.hint, /spaces/);
});

test('every response carries the security headers', async () => {
  const r = await call('GET', '/api/auth/password-policy');
  assert.strictEqual(r.headers.get('x-frame-options'), 'DENY');
  assert.strictEqual(r.headers.get('x-content-type-options'), 'nosniff');
});

// --- Login timer ----------------------------------------------------------------

test('5 wrong passwords pause that username from that address for 15 minutes', async () => {
  addUser('lola', GOOD, { passwordOk: 1 });
  const bad = () => call('POST', '/api/auth/login', { username: 'lola', password: 'wrong wrong wrong' });
  const results = [];
  for (let i = 0; i < 5; i++) results.push(await bad());
  assert.deepStrictEqual(results.map((r) => r.status), [401, 401, 401, 401, 429]);
  assert.strictEqual(results[2].body.attemptsLeft, 2, 'warns when two are left');
  assert.strictEqual(results[4].body.retryAfterSeconds, 900);
  assert.strictEqual(results[4].headers.get('retry-after'), '900');
  assert.match(results[4].body.error, /15 minutes/);

  // Even the right password is refused during the pause.
  assert.strictEqual((await call('POST', '/api/auth/login', { username: 'lola', password: GOOD })).status, 429);
  // Someone else on another address is not affected.
  assert.strictEqual((await call('POST', '/api/auth/login', { username: 'lola', password: GOOD }, { ip: '198.51.100.9' })).status, 200);

  now += 14 * 60 * 1000;
  assert.strictEqual((await call('POST', '/api/auth/login', { username: 'lola', password: GOOD })).status, 429);
  now += 61 * 1000;
  assert.strictEqual((await call('POST', '/api/auth/login', { username: 'lola', password: GOOD })).status, 200);
});

test('a second pause within a day lasts twice as long, capped at an hour', async () => {
  addUser('mo', GOOD, { passwordOk: 1 });
  const bad = () => call('POST', '/api/auth/login', { username: 'mo', password: 'wrong wrong wrong' });
  for (let i = 0; i < 5; i++) await bad();
  now += 15 * 60 * 1000 + 1000;
  let last;
  for (let i = 0; i < 5; i++) last = await bad();
  assert.strictEqual(last.status, 429);
  assert.strictEqual(last.body.retryAfterSeconds, 1800);
  now += 30 * 60 * 1000 + 1000;
  for (let i = 0; i < 5; i++) last = await bad();
  assert.strictEqual(last.body.retryAfterSeconds, 3600);
  now += 60 * 60 * 1000 + 1000;
  for (let i = 0; i < 5; i++) last = await bad();
  assert.strictEqual(last.body.retryAfterSeconds, 3600, 'stays at the one-hour cap');
});

test('a successful login clears the count, so mistakes do not add up', async () => {
  addUser('nia', GOOD, { passwordOk: 1 });
  for (let i = 0; i < 4; i++) await call('POST', '/api/auth/login', { username: 'nia', password: 'wrong wrong wrong' });
  assert.strictEqual((await call('POST', '/api/auth/login', { username: 'nia', password: GOOD })).status, 200);
  for (let i = 0; i < 4; i++) {
    assert.strictEqual((await call('POST', '/api/auth/login', { username: 'nia', password: 'wrong wrong wrong' })).status, 401);
  }
});

test('failures older than the 15-minute window stop counting', async () => {
  addUser('oz', GOOD, { passwordOk: 1 });
  for (let i = 0; i < 4; i++) await call('POST', '/api/auth/login', { username: 'oz', password: 'wrong wrong wrong' });
  now += 16 * 60 * 1000;
  for (let i = 0; i < 4; i++) {
    assert.strictEqual((await call('POST', '/api/auth/login', { username: 'oz', password: 'wrong wrong wrong' })).status, 401);
  }
});

test('trying many different usernames from one address is paused after 20 failures', async () => {
  let last;
  for (let i = 0; i < 20; i++) last = await call('POST', '/api/auth/login', { username: `ghost${i}`, password: 'wrong wrong wrong' });
  assert.strictEqual(last.status, 429);
  assert.strictEqual((await call('POST', '/api/auth/login', { username: 'ghost99', password: 'x' })).status, 429);
});

// --- Invite codes and signup ------------------------------------------------------------

test('guessing invite codes is paused after 10 misses, from the live check and from signup', async () => {
  const results = [];
  for (let i = 0; i < 10; i++) results.push(await call('POST', '/api/auth/check-code', { code: `ZZZZZZZ${i}` }));
  assert.deepStrictEqual(results.map((r) => r.status), [404, 404, 404, 404, 404, 404, 404, 404, 404, 429]);
  assert.strictEqual((await call('POST', '/api/auth/check-code', { code: 'ABCDEFGH' })).status, 429, 'even a real code, while paused');
  const signup = await call('POST', '/api/auth/signup', { username: 'newbie', password: GOOD, code: 'ABCDEFGH' });
  assert.strictEqual(signup.status, 429);
  // A real code from another address still works.
  assert.strictEqual((await call('POST', '/api/auth/check-code', { code: 'ABCDEFGH' }, { ip: '198.51.100.7' })).status, 200);
});

test('a wrong invite code at signup counts toward the same pause', async () => {
  let last;
  for (let i = 0; i < 10; i++) last = await call('POST', '/api/auth/signup', { username: `u${i}`, password: GOOD, code: `BADCODE${i}` });
  assert.strictEqual(last.status, 429);
});

test('signup applies the password rules and says why', async () => {
  const weak = await call('POST', '/api/auth/signup', { username: 'quinn', password: 'password1', code: 'ABCDEFGH' });
  assert.strictEqual(weak.status, 400);
  assert.match(weak.body.error, /at least 10/);
  const common = await call('POST', '/api/auth/signup', { username: 'quinn', password: 'Password123!', code: 'ABCDEFGH' });
  assert.match(common.body.error, /too common/);
  const ok = await call('POST', '/api/auth/signup', { username: 'quinn', password: 'spaces and-dashes_work', code: 'ABCDEFGH' });
  assert.strictEqual(ok.status, 201);
  assert.strictEqual(ok.body.passwordNotice, null);
  assert.strictEqual(db.prepare("SELECT password_ok FROM users WHERE username = 'quinn'").get().password_ok, 1);
});

test('refused signups are paused after 10, and one address can only make 15 accounts an hour', async () => {
  let last;
  for (let i = 0; i < 10; i++) last = await call('POST', '/api/auth/signup', { username: 'x', password: 'short' });
  assert.strictEqual(last.status, 429);

  for (let i = 0; i < 15; i++) {
    const r = await call('POST', '/api/auth/signup', { username: `maker${i}`, password: GOOD }, { ip: '198.51.100.50' });
    assert.strictEqual(r.status, 201, `account ${i}`);
  }
  const sixteenth = await call('POST', '/api/auth/signup', { username: 'maker15', password: GOOD }, { ip: '198.51.100.50' });
  assert.strictEqual(sixteenth.status, 429);
});

// --- Change password --------------------------------------------------------------

test('changing a password applies the rules, and a wrong current password is paused after 5', async () => {
  const id = addUser('rae', GOOD, { passwordOk: 1 });
  const cookie = `session_token=${auth.createSession(id)}`;
  const change = (body) => call('POST', '/api/auth/change-password', body, { cookie });
  assert.match((await change({ currentPassword: GOOD, newPassword: 'short' })).body.error, /at least 10/);
  assert.match((await change({ currentPassword: GOOD, newPassword: GOOD })).body.error, /same/);
  const results = [];
  for (let i = 0; i < 5; i++) results.push(await change({ currentPassword: 'wrong wrong wrong', newPassword: 'another good phrase' }));
  assert.deepStrictEqual(results.map((r) => r.status), [400, 400, 400, 400, 429]);
  assert.strictEqual((await change({ currentPassword: GOOD, newPassword: 'another good phrase' })).status, 429);
});

// --- Old passwords: 30-day review -----------------------------------------------------

test('an old weak password gets a 30-day notice at login, not a lockout', async () => {
  addUser('sid', 'password1');
  const r = await call('POST', '/api/auth/login', { username: 'sid', password: 'password1' });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.passwordNotice.mustChange, false);
  const days = (Date.parse(r.body.passwordNotice.deadline) - Date.now()) / 86400000;
  assert.ok(days > 29.9 && days <= 30, `deadline is about 30 days out (${days})`);

  // The clock starts once: a second login doesn't push it back.
  const again = await call('POST', '/api/auth/login', { username: 'sid', password: 'password1' });
  assert.strictEqual(again.body.passwordNotice.deadline, r.body.passwordNotice.deadline);

  // The app still works during the grace period.
  const cookie = r.headers.get('set-cookie').split(';')[0];
  assert.strictEqual((await call('GET', '/api/items', null, { cookie })).status, 200);
});

test('after the 30 days the app asks for a new password before anything else', async () => {
  const id = addUser('tam', 'password1');
  await call('POST', '/api/auth/login', { username: 'tam', password: 'password1' });
  db.prepare("UPDATE users SET password_review_deadline = '2020-01-01T00:00:00.000Z' WHERE id = ?").run(id);

  const login = await call('POST', '/api/auth/login', { username: 'tam', password: 'password1' });
  assert.strictEqual(login.status, 200);
  assert.strictEqual(login.body.passwordNotice.mustChange, true);
  const cookie = login.headers.get('set-cookie').split(';')[0];

  const blocked = await call('GET', '/api/items', null, { cookie });
  assert.strictEqual(blocked.status, 401);
  assert.strictEqual(blocked.body.reason, 'password_change_required');

  assert.strictEqual((await call('POST', '/api/auth/change-password', { currentPassword: 'password1', newPassword: 'password2' }, { cookie })).status, 400);
  const changed = await call('POST', '/api/auth/change-password', { currentPassword: 'password1', newPassword: GOOD }, { cookie });
  assert.strictEqual(changed.status, 204);
  const newCookie = changed.headers.get('set-cookie').split(';')[0];
  assert.strictEqual((await call('GET', '/api/items', null, { cookie: newCookie })).status, 200);
  const row = db.prepare("SELECT password_ok, password_review_deadline AS d FROM users WHERE username = 'tam'").get();
  assert.deepStrictEqual({ ...row }, { password_ok: 1, d: null });
});

test('a good existing password is simply marked ok at login', async () => {
  addUser('uma', GOOD);
  const r = await call('POST', '/api/auth/login', { username: 'uma', password: GOOD });
  assert.strictEqual(r.body.passwordNotice, null);
  assert.strictEqual(db.prepare("SELECT password_ok FROM users WHERE username = 'uma'").get().password_ok, 1);
});

test('a weak admin password must be changed at once: no grace period', async () => {
  addUser('boss', 'admin12345', { admin: true });
  const r = await call('POST', '/api/auth/login', { username: 'boss', password: 'admin12345' });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.passwordNotice.mustChange, true);
  const cookie = r.headers.get('set-cookie').split(';')[0];
  assert.strictEqual((await call('GET', '/api/admin/security', null, { cookie })).status, 401);
});

// --- Admin page ---------------------------------------------------------------------

test('the admin sees lockouts and password status, can unlock, and others cannot', async () => {
  const adminId = addUser('chief', GOOD, { admin: true, passwordOk: 1 });
  const adminCookie = `session_token=${auth.createSession(adminId)}`;
  const memberId = addUser('vic', GOOD, { passwordOk: 1 });
  const memberCookie = `session_token=${auth.createSession(memberId)}`;
  addUser('wes', 'password1');
  const unchecked = addUser('xan', GOOD);
  assert.ok(unchecked);

  for (let i = 0; i < 3; i++) await call('POST', '/api/auth/login', { username: 'vic', password: 'wrong wrong wrong' }, { ip: '198.51.100.20' });
  for (let i = 0; i < 5; i++) await call('POST', '/api/auth/login', { username: 'wes', password: 'wrong wrong wrong' }, { ip: '198.51.100.21' });
  await call('POST', '/api/auth/login', { username: 'wes', password: 'password1' }, { ip: '198.51.100.22' });

  assert.strictEqual((await call('GET', '/api/admin/security', null, { cookie: memberCookie })).status, 403);
  assert.strictEqual((await call('POST', '/api/admin/security/unlock', { key: 'x' }, { cookie: memberCookie })).status, 403);

  const sec = (await call('GET', '/api/admin/security', null, { cookie: adminCookie })).body;
  assert.strictEqual(sec.locked.length, 1);
  assert.strictEqual(sec.locked[0].label, 'wes');
  assert.strictEqual(sec.locked[0].ip, '198.51.100.21');
  assert.ok(sec.locked[0].retryAfter > 800);
  assert.ok(sec.watching.some((w) => w.label === 'vic' && w.fails === 3));
  const byName = Object.fromEntries(sec.passwords.map((p) => [p.username, p]));
  assert.strictEqual(byName.chief.state, 'ok');
  assert.strictEqual(byName.wes.state, 'review');
  assert.ok(byName.wes.deadline);
  assert.strictEqual(byName.xan.state, 'unchecked');

  const unlock = await call('POST', '/api/admin/security/unlock', { key: sec.locked[0].key }, { cookie: adminCookie });
  assert.strictEqual(unlock.status, 204);
  assert.strictEqual((await call('POST', '/api/auth/login', { username: 'wes', password: 'password1' }, { ip: '198.51.100.21' })).status, 200);
  assert.strictEqual((await call('POST', '/api/admin/security/unlock', { key: sec.locked[0].key }, { cookie: adminCookie })).status, 404);
});

test('the admin password reset counts as a good password', async () => {
  const adminId = addUser('chief2', GOOD, { admin: true, passwordOk: 1 });
  const adminCookie = `session_token=${auth.createSession(adminId)}`;
  const id = addUser('yan', 'password1', { passwordOk: 0, deadline: '2020-01-01T00:00:00.000Z' });
  const r = await call('POST', `/api/admin/users/${id}/reset-password`, null, { cookie: adminCookie });
  assert.strictEqual(r.status, 200);
  const login = await call('POST', '/api/auth/login', { username: 'yan', password: r.body.password });
  assert.strictEqual(login.body.passwordNotice, null);
});

test('the visitor address comes from CF-Connecting-IP, so each visitor has their own count', async () => {
  addUser('zed', GOOD, { passwordOk: 1 });
  for (let i = 0; i < 5; i++) await call('POST', '/api/auth/login', { username: 'zed', password: 'wrong wrong wrong' }, { ip: '203.0.113.77' });
  assert.strictEqual((await call('POST', '/api/auth/login', { username: 'zed', password: GOOD }, { ip: '203.0.113.77' })).status, 429);
  assert.strictEqual((await call('POST', '/api/auth/login', { username: 'zed', password: GOOD }, { ip: '203.0.113.78' })).status, 200);
});
