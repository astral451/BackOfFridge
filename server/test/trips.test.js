// Shared shopping trips (migration 006, src/trips.js, routes/trips.js):
// saves with trip: true go into the household's one current trip, two
// people's saves land in the same one, an idle trip ends itself, and one
// household never sees another's trip.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bof-trips-'));
process.env.DB_PATH = path.join(dir, 'inventory.db');
process.env.LOG_PATH = path.join(dir, 'app.log');

let server;
let base;
let db;

before(async () => {
  db = require('../src/db');
  db.prepare("INSERT INTO households (id, name, invite_code) VALUES (1, 'Home', 'ABCDEFGH'), (2, 'Other', 'HGFEDCBA')").run();
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    const h = Number(req.headers['x-test-household'] || 1);
    req.user = { status: 'active', householdId: h };
    req.householdId = h;
    req.username = req.headers['x-test-user'] || 'sam';
    next();
  });
  app.use('/api/items', require('../src/routes/items'));
  app.use('/api/trips', require('../src/routes/trips'));
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server.close();
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

async function call(method, url, body, headers = {}) {
  const res = await fetch(base + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}
const buy = (name, extra = {}, headers = {}) => call('POST', '/api/items', { name, trip: true, ...extra }, headers);
const current = (headers) => call('GET', '/api/trips/current', undefined, headers);

test('no trip until something is saved into one', async () => {
  assert.deepStrictEqual((await current()).body.trip, null);
  const plain = await call('POST', '/api/items', { name: 'Not on a trip' });
  assert.strictEqual(plain.status, 201);
  assert.strictEqual(plain.body.trip, undefined);
  assert.deepStrictEqual((await current()).body.trip, null);
});

test('two people saving land in one shared trip, newest first', async () => {
  const a = await buy('Eggs', { quantity: 12, location: 'Fridge' });
  assert.strictEqual(a.status, 201);
  assert.match(a.body.trip.id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.strictEqual(a.body.trip.count, 1);
  const b = await buy('Bread', {}, { 'x-test-user': 'alex' });
  assert.deepStrictEqual(b.body.trip, { id: a.body.trip.id, count: 2, todo: 0, ticked: null, maybe: [] });

  const trip = (await current()).body.trip;
  assert.strictEqual(trip.id, a.body.trip.id);
  assert.strictEqual(trip.status, 'active');
  assert.strictEqual(trip.count, 2);
  assert.deepStrictEqual(trip.entries.map((e) => [e.name, e.added_by]), [['Bread', 'alex'], ['Eggs', 'sam']]);
  assert.strictEqual(trip.entries[1].quantity, 12);
  assert.strictEqual(trip.entries[1].location, 'Fridge');
});

test('rows show the item as it is now, and deleted items stay listed', async () => {
  const trip = (await current()).body.trip;
  const eggs = trip.entries.find((e) => e.name === 'Eggs');
  const bread = trip.entries.find((e) => e.name === 'Bread');
  await call('PATCH', `/api/items/${eggs.item_id}`, { name: 'Large eggs' });
  await call('DELETE', `/api/items/${bread.item_id}`);
  const after = (await current()).body.trip.entries;
  assert.deepStrictEqual(after.map((e) => [e.name, e.deleted]), [['Bread', true], ['Large eggs', false]]);
});

test('another household sees none of it, and has its own trip', async () => {
  const other = { 'x-test-household': '2' };
  assert.deepStrictEqual((await current(other)).body.trip, null);
  const mine = (await current()).body.trip;
  assert.strictEqual((await call('POST', `/api/trips/${mine.id}/end`, {}, other)).status, 404);
  const theirs = await buy('Milk', {}, other);
  assert.notStrictEqual(theirs.body.trip.id, mine.id);
  assert.strictEqual(theirs.body.trip.count, 1);
  assert.strictEqual((await current()).body.trip.count, 2);
});

test('End trip: the items stay, the next save starts a new trip', async () => {
  const before = (await current()).body.trip;
  assert.strictEqual((await call('POST', `/api/trips/${before.id}/end`)).status, 204);
  assert.deepStrictEqual((await current()).body.trip, null);
  assert.strictEqual(db.prepare("SELECT status FROM trips WHERE id = ?").get(before.id).status, 'done');
  const next = await buy('Butter');
  assert.notStrictEqual(next.body.trip.id, before.id);
  assert.strictEqual(next.body.trip.count, 1);
  assert.ok(db.prepare("SELECT 1 FROM items WHERE name = 'Large eggs'").get());
});

test('a trip with no save for 3 hours ends by itself', async () => {
  const trip = (await current()).body.trip;
  db.prepare("UPDATE trips SET last_activity_at = datetime('now', '-3 hours', '-1 minute') WHERE id = ?").run(trip.id);
  assert.deepStrictEqual((await current()).body.trip, null);
  const row = db.prepare('SELECT status, ended_at, last_activity_at FROM trips WHERE id = ?').get(trip.id);
  assert.strictEqual(row.status, 'done');
  assert.strictEqual(row.ended_at, row.last_activity_at);
  const next = await buy('Jam');
  assert.notStrictEqual(next.body.trip.id, trip.id);
});

test('a trip just under 3 hours idle is still current', async () => {
  const trip = (await current()).body.trip;
  db.prepare("UPDATE trips SET last_activity_at = datetime('now', '-2 hours', '-59 minutes') WHERE id = ?").run(trip.id);
  assert.strictEqual((await current()).body.trip.id, trip.id);
});

// --- The shopping list (household 3, from a clean slate) ---------------

const H3 = { 'x-test-household': '3' };
const list = () => call('GET', '/api/trips/list', undefined, H3);
const addToList = (body) => call('POST', '/api/trips/list/entries', body, H3);
const names = (rows) => rows.map((r) => r.name);

test('suggestions: used up, low stock and expiring, each product once', async () => {
  db.prepare("INSERT INTO households (id, name, invite_code) VALUES (3, 'Third', 'JKMNPQRS')").run();
  const item = async (body) => (await call('POST', '/api/items', body, H3)).body;
  const soon = db.prepare("SELECT date('now', 'localtime', '+2 days') AS d").get().d;
  const later = db.prepare("SELECT date('now', 'localtime', '+30 days') AS d").get().d;

  const coffee = await item({ name: 'Coffee', quantity: 1 });
  await call('POST', `/api/items/${coffee.id}/consume`, {}, H3);                 // used up
  const tea = await item({ name: 'Tea', quantity: 1 });
  await call('POST', `/api/items/${tea.id}/consume`, {}, H3);
  await item({ name: 'tea ', quantity: 2 });                                    // ...but more in stock
  const old = await item({ name: 'Old cheese', quantity: 1 });
  await call('POST', `/api/items/${old.id}/throw-out`, {}, H3);                 // thrown out counts
  await item({ name: 'Rice', quantity: 1, low_stock_threshold: 2 });            // low stock
  await item({ name: 'Yogurt', quantity: 4, expiration_date: soon });           // expiring
  await item({ name: 'Butter', quantity: 1, low_stock_threshold: 1, expiration_date: soon }); // both: low stock wins
  await item({ name: 'Flour', quantity: 5, expiration_date: later });           // nothing

  const { list: l, suggestions: s } = (await list()).body;
  assert.strictEqual(l, null);
  assert.deepStrictEqual(names(s.used).sort(), ['Coffee', 'Old cheese']);
  assert.deepStrictEqual(names(s.low_stock).sort(), ['Butter', 'Rice']);
  assert.deepStrictEqual(names(s.expiring), ['Yogurt']);
  assert.strictEqual(s.used.find((x) => x.name === 'Old cheese').how, 'thrown_out');
});

test('adding to the list: starts it, no duplicates, and leaves the suggestions', async () => {
  const a = await addToList({ name: 'Coffee', source: 'used' });
  assert.strictEqual(a.status, 201);
  assert.strictEqual(a.body.quantity, null);
  const again = await addToList({ name: ' coffee ' });
  assert.strictEqual(again.status, 200);
  assert.strictEqual(again.body.id, a.body.id);
  assert.strictEqual(a.body.added, true);
  assert.strictEqual(again.body.added, false);
  const eggs = await addToList({ name: 'Eggs', quantity: 12 });
  assert.strictEqual(eggs.body.quantity, 12);
  assert.strictEqual((await addToList({ name: 'X', quantity: -1 })).status, 400);
  assert.strictEqual((await addToList({ name: '' })).status, 400);

  const { list: l, suggestions: s } = (await list()).body;
  assert.strictEqual(l.status, 'planned');
  // /current carries the list too, for the "added to the shopping list" notice.
  assert.strictEqual((await current(H3)).body.list.id, l.id);
  assert.deepStrictEqual(names(l.entries), ['Eggs', 'Coffee']);
  assert.ok(!names(s.used).includes('Coffee'));
  // The list isn't a trip yet.
  assert.deepStrictEqual((await current(H3)).body.trip, null);
});

test('list rows: change the quantity, remove one', async () => {
  const eggs = (await list()).body.list.entries.find((e) => e.name === 'Eggs');
  const changed = await call('PATCH', `/api/trips/entries/${eggs.id}`, { quantity: 6, unit: 'large' }, H3);
  assert.strictEqual(changed.body.quantity, 6);
  assert.strictEqual(changed.body.unit, 'large');
  const cleared = await call('PATCH', `/api/trips/entries/${eggs.id}`, { quantity: null }, H3);
  assert.strictEqual(cleared.body.quantity, null);
  const tmp = (await addToList({ name: 'Temp' })).body;
  assert.strictEqual((await call('DELETE', `/api/trips/entries/${tmp.id}`, undefined, H3)).status, 204);
  assert.ok(!names((await list()).body.list.entries).includes('Temp'));
  // Another household can't touch them.
  assert.strictEqual((await call('PATCH', `/api/trips/entries/${eggs.id}`, { quantity: 1 })).status, 404);
  assert.strictEqual((await call('DELETE', `/api/trips/entries/${eggs.id}`)).status, 404);
});

test('Start shopping: the list becomes the trip, and saves tick it off', async () => {
  await addToList({ name: 'Cereal', barcode: '0041192100147' });
  await addToList({ name: 'Bananas' });
  const l = (await list()).body.list;
  assert.strictEqual((await call('POST', `/api/trips/${l.id}/start`)).status, 404); // not this household's
  const started = await call('POST', `/api/trips/${l.id}/start`, {}, H3);
  assert.strictEqual(started.status, 200);
  assert.strictEqual(started.body.trip.id, l.id);
  assert.strictEqual(started.body.trip.status, 'active');
  assert.strictEqual((await list()).body.list, null);

  // Same name, different case: ticks Coffee. Barcode: ticks Cereal though
  // the scanned name differs. Something not listed: a new row.
  const c = await buy('COFFEE', {}, H3);
  assert.deepStrictEqual(c.body.trip, { id: l.id, count: 1, todo: 3, ticked: 'Coffee', maybe: [] });
  const w = await buy('Frosted Mini Wheats', { barcode: '0041192100147' }, H3);
  assert.strictEqual(w.body.trip.ticked, 'Cereal');
  const j = await buy('Jam', {}, H3);
  assert.strictEqual(j.body.trip.ticked, null);
  assert.strictEqual(j.body.trip.count, 3);

  // Not an exact name, but close: nothing is ticked on its own. The save
  // says which listed rows might match, and "yes" ticks that row.
  await call('POST', `/api/trips/${l.id}/entries`, { name: 'Pie crust' }, H3);
  await call('POST', `/api/trips/${l.id}/entries`, { name: 'Pure sparkling water' }, H3);
  const pc = await buy('Pie crusts', {}, H3);
  assert.strictEqual(pc.body.trip.ticked, null);
  assert.deepStrictEqual(pc.body.trip.maybe.map((m) => m.name), ['Pie crust']);
  assert.strictEqual(pc.body.trip.maybe[0].on_list, false);
  const pieRow = (await current(H3)).body.trip.entries.find((e) => e.name === 'Pie crust');
  assert.ok(!pieRow.bought_at);
  const yes = await call('POST', `/api/trips/entries/${pc.body.trip.maybe[0].id}/match`, { item_id: pc.body.id }, H3);
  assert.strictEqual(yes.status, 200);
  assert.ok(yes.body.bought_at);
  const sw = await buy('Sparkling Natural Mineral Water', {}, H3);
  assert.deepStrictEqual(sw.body.trip.maybe.map((m) => m.name), ['Pure sparkling water']);
  // Declined ("no"): the row stays, and the saved item stays its own row.
  const afterNo = (await current(H3)).body.trip.entries;
  assert.ok(!afterNo.find((e) => e.name === 'Pure sparkling water').bought_at);
  // Another household can't match its rows.
  assert.strictEqual((await call('POST', `/api/trips/entries/${sw.body.trip.maybe[0].id}/match`, { item_id: sw.body.id })).status, 404);
  // Take the unmatched row off so the counts below stay as they were.
  await call('DELETE', `/api/trips/entries/${sw.body.trip.maybe[0].id}`, undefined, H3);

  // Bananas ticked by hand: on the trip, but not a saved item.
  const trip = (await current(H3)).body.trip;
  const bananas = trip.entries.find((e) => e.name === 'Bananas');
  const ticked = await call('POST', `/api/trips/entries/${bananas.id}/tick`, { ticked: true }, H3);
  assert.ok(ticked.body.bought_at);
  const after = (await current(H3)).body.trip;
  assert.strictEqual(after.count, 5);
  const still = after.entries.filter((e) => !e.bought_at);
  assert.deepStrictEqual(names(still), ['Eggs']);
  const coffeeRow = after.entries.find((e) => e.source === 'used');
  assert.strictEqual(coffeeRow.name, 'COFFEE'); // shown as the item now
  // Bought rows can't be removed; a hand tick can be undone.
  assert.strictEqual((await call('DELETE', `/api/trips/entries/${coffeeRow.id}`, undefined, H3)).status, 409);
  await call('POST', `/api/trips/entries/${bananas.id}/tick`, { ticked: false }, H3);
  assert.deepStrictEqual(names((await current(H3)).body.trip.entries.filter((e) => !e.bought_at)).sort(), ['Bananas', 'Eggs']);
});

test('buying something on the unstarted shopping list ticks it off the list', async () => {
  db.prepare("INSERT INTO households (id, name, invite_code) VALUES (9, 'Ninth', 'ZYXWVUT9')").run();
  const H = { 'x-test-household': '9' };
  const add = (name) => call('POST', '/api/trips/list/entries', { name }, H);
  await add('Butter');
  await add('Orange juice');
  const b = await buy('butter', {}, H);
  assert.strictEqual(b.body.trip.ticked, 'Butter');
  assert.deepStrictEqual(b.body.trip.maybe, []);
  const l = (await call('GET', '/api/trips/list', undefined, H)).body.list;
  assert.ok(l.entries.find((e) => e.name === 'butter' || e.name === 'Butter').bought_at);
  assert.ok(!l.entries.find((e) => e.name === 'Orange juice').bought_at);
  // A close match on the list is only offered, and "yes" ticks it.
  const oj = await buy('Orange juice pulp free', {}, H);
  assert.strictEqual(oj.body.trip.ticked, null);
  assert.deepStrictEqual(oj.body.trip.maybe.map((m) => [m.name, m.on_list]), [['Orange juice', true]]);
  const yes = await call('POST', `/api/trips/entries/${oj.body.trip.maybe[0].id}/match`, { item_id: oj.body.id }, H);
  assert.ok(yes.body.bought_at);
  const after = (await call('GET', '/api/trips/list', undefined, H)).body.list;
  assert.strictEqual(after.entries.filter((e) => !e.bought_at).length, 0);
});

test('"not starting a trip": the list is ticked but no trip is started', async () => {
  db.prepare("INSERT INTO households (id, name, invite_code) VALUES (10, 'Tenth', 'ZYXWVUT8')").run();
  const H = { 'x-test-household': '10' };
  await call('POST', '/api/trips/list/entries', { name: 'Rice' }, H);
  await call('POST', '/api/trips/list/entries', { name: 'Brown rice basmati' }, H);
  const r = await call('POST', '/api/items', { name: 'rice', trip: 'list' }, H);
  assert.strictEqual(r.body.trip.ticked, 'Rice');
  assert.strictEqual(r.body.trip.id, null);
  assert.strictEqual((await current(H)).body.trip, null); // nobody is "shopping now"
  const m = await call('POST', '/api/items', { name: 'Basmati rice', trip: 'list' }, H);
  assert.deepStrictEqual(m.body.trip.maybe.map((x) => x.name), ['Brown rice basmati']);
  assert.strictEqual((await current(H)).body.trip, null);
  const l = (await call('GET', '/api/trips/list', undefined, H)).body.list;
  assert.strictEqual(l.entries.filter((e) => e.bought_at).length, 1);
});

test('renaming an item, or a list row, rechecks the list', async () => {
  db.prepare("INSERT INTO households (id, name, invite_code) VALUES (11, 'Eleventh', 'ZYXWVUT7')").run();
  const H = { 'x-test-household': '11' };
  const add = (name) => call('POST', '/api/trips/list/entries', { name }, H);
  await add('Uncrustables');
  await add('Tortillas');
  // Scanned under Open Food Facts' wording: nothing matches.
  const pbj = await call('POST', '/api/items', { name: 'Peanut butter and jelly sandwiches', trip: 'list' }, H);
  assert.strictEqual(pbj.body.trip.ticked, null);
  // Renaming the item to the list's word ticks the row.
  const renamed = await call('PATCH', `/api/items/${pbj.body.id}`, { name: 'uncrustables' }, H);
  assert.strictEqual(renamed.body.ticked, 'Uncrustables');
  let l = (await call('GET', '/api/trips/list', undefined, H)).body.list;
  assert.ok(l.entries.find((e) => e.name.toLowerCase() === 'uncrustables').bought_at);
  // Renaming it again doesn't tick anything else.
  assert.strictEqual((await call('PATCH', `/api/items/${pbj.body.id}`, { name: 'Tortillas' }, H)).body.ticked, undefined);

  // Other way round: the list row is renamed to the scanned name.
  const wraps = await call('POST', '/api/items', { name: 'Flour wraps', trip: 'list' }, H);
  const row = l.entries.find((e) => e.name === 'Tortillas');
  const r = await call('PATCH', `/api/trips/entries/${row.id}`, { name: 'flour wraps' }, H);
  assert.strictEqual(r.body.matched, 'Flour wraps');
  assert.ok(r.body.bought_at);
  // A rename that matches nothing just renames.
  await add('Milk');
  l = (await call('GET', '/api/trips/list', undefined, H)).body.list;
  const milk = l.entries.find((e) => e.name === 'Milk');
  const r2 = await call('PATCH', `/api/trips/entries/${milk.id}`, { name: 'Whole milk' }, H);
  assert.strictEqual(r2.body.matched, null);
  assert.strictEqual(r2.body.name, 'Whole milk');
  // Bought before the list note was written: not what the note was for.
  const early = await call('POST', '/api/items', { name: 'Red bell', trip: 'list' }, H);
  db.prepare("UPDATE items SET created_at = datetime('now', '-1 hours') WHERE id = ?").run(early.body.id);
  await add('Red pepper');
  const note = (await call('GET', '/api/trips/list', undefined, H)).body.list.entries.find((e) => e.name === 'Red pepper');
  assert.strictEqual((await call('PATCH', `/api/items/${early.body.id}`, { name: 'Red pepper' }, H)).body.ticked, undefined);
  const note2 = await call('PATCH', `/api/trips/entries/${note.id}`, { name: 'red pepper' }, H);
  assert.strictEqual(note2.body.matched, null);
  // Bought after the note was written: renaming the item ticks it.
  const later = await call('POST', '/api/items', { name: 'Red bell', trip: 'list' }, H);
  assert.strictEqual((await call('PATCH', `/api/items/${later.body.id}`, { name: 'red pepper' }, H)).body.ticked, 'red pepper');
  // An item bought long ago isn't matched by a later rename.
  db.prepare("UPDATE items SET created_at = datetime('now', '-5 days') WHERE id = ?").run(wraps.body.id);
  await add('Old thing');
  const old = await call('POST', '/api/items', { name: 'Bagels', trip: 'list' }, H);
  db.prepare("UPDATE items SET created_at = datetime('now', '-5 days') WHERE id = ?").run(old.body.id);
  const late = await call('PATCH', `/api/items/${old.body.id}`, { name: 'Old thing' }, H);
  assert.strictEqual(late.body.ticked, undefined);
});

test('Start shopping while a trip is already going joins the list to it', async () => {
  const going = (await current(H3)).body.trip;
  await addToList({ name: 'Bread' });
  const l = (await list()).body.list;
  assert.notStrictEqual(l.id, going.id);
  const started = await call('POST', `/api/trips/${l.id}/start`, {}, H3);
  assert.strictEqual(started.body.trip.id, going.id);
  assert.ok(names(started.body.trip.entries).includes('Bread'));
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM trips WHERE id = ?').get(l.id).n, 0);
  assert.strictEqual((await list()).body.list, null);
});

// --- The Lists page (household 4, from a clean slate) -----------------

const H4 = { 'x-test-household': '4' };
const overview = (q = '') => call('GET', '/api/trips' + q, undefined, H4);

test('the Lists overview: nothing yet', async () => {
  db.prepare("INSERT INTO households (id, name, invite_code) VALUES (4, 'Fourth', 'TUVWXYZ2')").run();
  assert.deepStrictEqual((await overview()).body, { active: null, planned: null, past: [], more: false });
});

test('the Lists overview: shopping now, the list, past trips', async () => {
  // A trip from the list: 2 listed, 1 got by saving, 1 left; plus 1 off-list.
  await call('POST', '/api/trips/list/entries', { name: 'Bread' }, H4);
  await call('POST', '/api/trips/list/entries', { name: 'Milk', quantity: 2, unit: 'gal' }, H4);
  const list = (await call('GET', '/api/trips/list', undefined, H4)).body.list;
  await call('POST', `/api/trips/${list.id}/start`, {}, H4);
  await buy('milk', {}, { ...H4, 'x-test-user': 'alex' });
  await buy('Jam', {}, H4);
  // Someone at home adds to it; adding it twice doesn't duplicate.
  const add = await call('POST', `/api/trips/${list.id}/entries`, { name: 'Coffee' }, { ...H4, 'x-test-user': 'kim' });
  assert.strictEqual(add.status, 201);
  assert.strictEqual(add.body.added, true);
  assert.strictEqual(add.body.added_by, 'kim');
  assert.strictEqual((await call('POST', `/api/trips/${list.id}/entries`, { name: 'coffee' }, H4)).body.added, false);
  // And a new list for next time.
  await call('POST', '/api/trips/list/entries', { name: 'Rice' }, H4);

  let o = (await overview()).body;
  assert.strictEqual(o.active.id, list.id);
  assert.deepStrictEqual(
    [o.active.got, o.active.ticked, o.active.todo, o.active.listed, o.active.listed_got],
    [2, 0, 2, 3, 1],
  );
  assert.deepStrictEqual(o.active.people, ['alex', 'sam']);
  assert.deepStrictEqual(o.active.waiting.map((w) => w.name), ['Coffee', 'Bread']);
  assert.strictEqual(o.planned.todo, 1);
  assert.deepStrictEqual(o.planned.waiting.map((w) => w.name), ['Rice']);
  assert.deepStrictEqual(o.past, []);

  // Ending it: it's past, with 2 not found; it can't be added to now.
  await call('POST', `/api/trips/${list.id}/end`, {}, H4);
  assert.strictEqual((await call('POST', `/api/trips/${list.id}/entries`, { name: 'Late' }, H4)).status, 404);
  o = (await overview()).body;
  assert.strictEqual(o.active, null);
  assert.strictEqual(o.past.length, 1);
  assert.strictEqual(o.past[0].id, list.id);
  assert.strictEqual(o.past[0].todo, 2);
  // Not another household's.
  assert.strictEqual((await call('POST', `/api/trips/${o.planned.id}/entries`, { name: 'X' })).status, 404);
});

test('past trips come newest first, 20 at a time', async () => {
  const ids = [];
  for (let i = 0; i < 22; i++) {
    const t = (await buy('Thing ' + i, {}, H4)).body.trip;
    await call('POST', `/api/trips/${t.id}/end`, {}, H4);
    db.prepare("UPDATE trips SET started_at = datetime('now', ?) WHERE id = ?").run(`-${i + 1} days`, t.id);
    ids.push(t.id);
  }
  const first = (await overview()).body;
  assert.strictEqual(first.past.length, 20);
  assert.strictEqual(first.more, true);
  const last = first.past[first.past.length - 1];
  const next = (await overview('?before=' + encodeURIComponent(last.started_at))).body;
  assert.strictEqual(next.more, false);
  assert.strictEqual(first.past.length + next.past.length, 23);
  // Empty trips (nothing on them) aren't listed.
  db.prepare("INSERT INTO trips (id, household_id, status, started_at) VALUES ('empty', 4, 'done', datetime('now'))").run();
  assert.ok(!(await overview()).body.past.some((t) => t.id === 'empty'));
});

// --- A past trip (household 5) -----------------------------------------

const H5 = { 'x-test-household': '5' };

test('a past trip: not found goes back on the list; "Same as your ...?"', async () => {
  db.prepare("INSERT INTO households (id, name, invite_code) VALUES (5, 'Fifth', 'ABCDEFG2')").run();
  // Bought before, under the household's own name and no barcode.
  const old = (await call('POST', '/api/items', { name: '2% milk', quantity: 1, unit: 'gal' }, H5)).body;
  db.prepare("UPDATE items SET created_at = datetime('now', '-10 days') WHERE id = ?").run(old.id);

  // A trip from a list: Bread and Bananas never found; a scan saved as "Milk 2%".
  await call('POST', '/api/trips/list/entries', { name: 'Bread' }, H5);
  await call('POST', '/api/trips/list/entries', { name: 'Bananas', quantity: 6 }, H5);
  const list = (await call('GET', '/api/trips/list', undefined, H5)).body.list;
  await call('POST', `/api/trips/${list.id}/start`, {}, H5);
  const scanned = (await buy('Milk 2%', { barcode: '0041192100147' }, H5)).body;
  await buy('Jam', {}, H5);
  await call('POST', `/api/trips/${list.id}/end`, {}, H5);

  const view = (await call('GET', `/api/trips/${list.id}`, undefined, H5)).body.trip;
  assert.strictEqual(view.status, 'done');
  const byName = Object.fromEntries(view.entries.map((e) => [e.name, e]));
  assert.strictEqual(byName['Milk 2%'].same_as, '2% milk');
  assert.strictEqual(byName.Jam.same_as, null);
  assert.strictEqual(byName.Bread.bought_at, null);
  assert.strictEqual((await call('GET', `/api/trips/${list.id}`)).status, 404); // another household

  // Not found -> the shopping list, once.
  const carry = await call('POST', `/api/trips/${list.id}/carry-over`, {}, H5);
  assert.deepStrictEqual(carry.body, { added: 2, already: 0 });
  assert.deepStrictEqual((await call('POST', `/api/trips/${list.id}/carry-over`, {}, H5)).body, { added: 0, already: 2 });
  const next = (await call('GET', '/api/trips/list', undefined, H5)).body.list;
  assert.deepStrictEqual(next.entries.map((e) => [e.name, e.quantity]).sort(), [['Bananas', 6], ['Bread', null]]);

  // "Yes, rename": the item takes the name, the old one gets the barcode,
  // and scanning the barcode now fills in "2% milk".
  assert.strictEqual((await call('POST', `/api/items/${scanned.id}/same-as`, { name: 'Nope' }, H5)).status, 400);
  const r = await call('POST', `/api/items/${scanned.id}/same-as`, { name: '2% MILK' }, H5);
  assert.strictEqual(r.status, 200);
  assert.deepStrictEqual([r.body.renamed, r.body.linked, r.body.item.name], [1, 1, '2% milk']);
  assert.strictEqual(db.prepare('SELECT barcode FROM items WHERE id = ?').get(old.id).barcode, '0041192100147');
  assert.strictEqual(db.prepare("SELECT name FROM products WHERE household_id = 5 AND barcode = '0041192100147'").get().name, '2% milk');
  const after = (await call('GET', `/api/trips/${list.id}`, undefined, H5)).body.trip;
  const milk = after.entries.find((e) => e.item_id === scanned.id);
  assert.deepStrictEqual([milk.name, milk.same_as], ['2% milk', null]);
});
