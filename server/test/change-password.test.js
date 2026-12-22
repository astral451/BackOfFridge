// A signed-in user changing their own password.
// Run from server/: npm test
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bof-chpw-'));
process.env.DB_PATH = path.join(dir, 'inventory.db');
process.env.LOG_PATH = path.join(dir, 'app.log');

const app = require('../src/index');
const db = require('../src/db');
const auth = require('../src/auth');

let server, base, userId, cookie, otherCookie;

before(async () => {
  db.prepare("INSERT INTO households (id, name, invite_code) VALUES (1, 'Home', 'ABCDEFGH')").run();
  userId = db.prepare("INSERT INTO users (username, password_hash, household_id, status) VALUES ('sam', ?, 1, 'active')")
    .run(auth.hashPassword('oldpassword')).lastInsertRowid;
  cookie = `session_token=${auth.createSession(userId)}`;
  otherCookie = `session_token=${auth.createSession(userId)}`;
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server.close();
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

function change(body, c) {
  return fetch(base + '/api/auth/change-password', {
    method: 'POST',
    headers: Object.assign({ 'Content-Type': 'application/json' }, c ? { Cookie: c } : {}),
    body: JSON.stringify(body),
  });
}

test('needs a login, the right current password and a long enough new one', async () => {
  assert.strictEqual((await change({ currentPassword: 'oldpassword', newPassword: 'green kettle sings' })).status, 401);
  assert.strictEqual((await change({ currentPassword: 'wrong', newPassword: 'green kettle sings' }, cookie)).status, 400);
  assert.strictEqual((await change({ currentPassword: 'oldpassword', newPassword: 'abc' }, cookie)).status, 400);
  const hash = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(userId).password_hash;
  assert.ok(auth.verifyPassword('oldpassword', hash));
});

test('changing it keeps this session, drops the others, and the new password works', async () => {
  const res = await change({ currentPassword: 'oldpassword', newPassword: 'green kettle sings' }, cookie);
  assert.strictEqual(res.status, 204);
  const hash = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(userId).password_hash;
  assert.ok(auth.verifyPassword('green kettle sings', hash));
  assert.ok(!auth.verifyPassword('oldpassword', hash));
  const newCookie = res.headers.get('set-cookie').split(';')[0];
  assert.strictEqual((await fetch(base + '/api/items', { headers: { Cookie: newCookie } })).status, 200);
  assert.strictEqual((await fetch(base + '/api/items', { headers: { Cookie: otherCookie } })).status, 401);
});
