// The per-account choice of how a row's actions open.
// Run from server/: npm test
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bof-prefs-'));
process.env.DB_PATH = path.join(dir, 'inventory.db');
process.env.LOG_PATH = path.join(dir, 'app.log');

const app = require('../src/index');
const db = require('../src/db');
const auth = require('../src/auth');

let server, base, sam, samPhone, alex;

before(async () => {
  db.prepare("INSERT INTO households (id, name, invite_code) VALUES (1, 'Home', 'ABCDEFGH')").run();
  const addUser = (name) => db.prepare("INSERT INTO users (username, password_hash, household_id, status) VALUES (?, ?, 1, 'active')")
    .run(name, auth.hashPassword('password')).lastInsertRowid;
  const samId = addUser('sam');
  sam = `session_token=${auth.createSession(samId)}`;
  samPhone = `session_token=${auth.createSession(samId)}`;
  alex = `session_token=${auth.createSession(addUser('alex'))}`;
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server.close();
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const me = async (cookie) => (await fetch(base + '/api/auth/me', { headers: { Cookie: cookie } })).json();
const save = (body, cookie) => fetch(base + '/api/auth/preferences', {
  method: 'PATCH',
  headers: Object.assign({ 'Content-Type': 'application/json' }, cookie ? { Cookie: cookie } : {}),
  body: JSON.stringify(body),
});

test('swipe until chosen; the choice follows the account, not other people', async () => {
  assert.strictEqual((await me(sam)).rowActions, 'swipe');
  const res = await save({ rowActions: 'sheet' }, sam);
  assert.strictEqual(res.status, 200);
  assert.strictEqual((await res.json()).rowActions, 'sheet');
  assert.strictEqual((await me(samPhone)).rowActions, 'sheet');
  assert.strictEqual((await me(alex)).rowActions, 'swipe');
});

test('needs a login and a known choice', async () => {
  assert.strictEqual((await save({ rowActions: 'tap' })).status, 401);
  assert.strictEqual((await save({ rowActions: 'menu' }, alex)).status, 400);
  assert.strictEqual((await save({}, alex)).status, 400);
  assert.strictEqual((await me(alex)).rowActions, 'swipe');
});
