// Admin "reset password": new generated password returned once, old one
// stops working, sessions are destroyed, admins and non-admins are guarded.
// Run from server/: npm test
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bof-reset-'));
process.env.DB_PATH = path.join(dir, 'inventory.db');
process.env.LOG_PATH = path.join(dir, 'app.log');

const app = require('../src/index');
const db = require('../src/db');
const auth = require('../src/auth');

let server, base, memberId, memberCookie, adminId, adminCookie;

before(async () => {
  db.prepare("INSERT INTO households (id, name, invite_code) VALUES (1, 'Home', 'ABCDEFGH')").run();
  memberId = db.prepare("INSERT INTO users (username, password_hash, household_id, status) VALUES ('sam', ?, 1, 'active')")
    .run(auth.hashPassword('oldpassword')).lastInsertRowid;
  adminId = db.prepare("INSERT INTO users (username, password_hash, status, is_admin) VALUES ('root', 'x', 'active', 1)").run().lastInsertRowid;
  memberCookie = `session_token=${auth.createSession(memberId)}`;
  adminCookie = `session_token=${auth.createSession(adminId)}`;
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server.close();
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

async function post(url, cookie) {
  const res = await fetch(base + url, { method: 'POST', headers: cookie ? { Cookie: cookie } : {} });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

test('only an admin can reset a password', async () => {
  assert.strictEqual((await post(`/api/admin/users/${memberId}/reset-password`)).status, 401);
  assert.strictEqual((await post(`/api/admin/users/${memberId}/reset-password`, memberCookie)).status, 403);
});

test('admin accounts and unknown ids are refused', async () => {
  assert.strictEqual((await post(`/api/admin/users/${adminId}/reset-password`, adminCookie)).status, 400);
  assert.strictEqual((await post('/api/admin/users/9999/reset-password', adminCookie)).status, 404);
});

test('reset returns a new working password, kills the old one and the sessions', async () => {
  const r = await post(`/api/admin/users/${memberId}/reset-password`, adminCookie);
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.username, 'sam');
  assert.ok(r.body.password.length >= 20);
  const hash = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(memberId).password_hash;
  assert.ok(auth.verifyPassword(r.body.password, hash));
  assert.ok(!auth.verifyPassword('oldpassword', hash));
  const me = await fetch(base + '/api/items', { headers: { Cookie: memberCookie } });
  assert.strictEqual(me.status, 401);
});
