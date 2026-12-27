// Recipes (migration 007, src/recipes.js, routes/recipes.js): storage,
// scaling, the inventory check (units, percent used, expiry, alternatives,
// always-on-hand), and missing -> shopping list. Real routes, stub login.
// Run from server/: npm test
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bof-recipes-'));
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
    req.username = 'sam';
    next();
  });
  app.use('/api/items', require('../src/routes/items'));
  app.use('/api/trips', require('../src/routes/trips'));
  app.use('/api/recipes', require('../src/routes/recipes'));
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
const H2 = { 'x-test-household': '2' };
const addItem = (body, h) => call('POST', '/api/items', { location: 'Pantry', ...body }, h);
const iso = (daysFromNow) => {
  const d = new Date();
  d.setDate(d.getDate() + daysFromNow);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const CABBAGE = {
  title: 'Cabbage and Polska Sausage',
  servings: 4,
  steps: ['Slice the sausage and brown it.', 'Add the cabbage and onion, cover and cook until tender.'],
  ingredients: [
    { name: 'polska sausage', qty: 1, unit: 'lb' },
    { name: 'green cabbage', qty: 1, unit: 'head' },
    { name: 'onion', qty: 1, unit: '' },
    { name: 'butter', qty: 2, unit: 'tbsp' },
    { name: 'salt', qty: 1, unit: 'tsp' },
    { name: 'water', qty: 0.5, unit: 'cup', always_have: true },
    { name: 'black pepper', qty_min: null, qty_max: null },
    { name: '' },
  ],
};

test('create, read back, list; blank ingredient rows are dropped', async () => {
  const bad = await call('POST', '/api/recipes', { title: ' ' });
  assert.strictEqual(bad.status, 400);
  const made = await call('POST', '/api/recipes', CABBAGE);
  assert.strictEqual(made.status, 201);
  assert.strictEqual(made.body.ingredients.length, 7);
  assert.strictEqual(made.body.ingredients[3].unit, 'tbsp');
  const list = (await call('GET', '/api/recipes')).body;
  assert.deepStrictEqual(list.map((r) => [r.title, r.ingredient_count]), [['Cabbage and Polska Sausage', 7]]);
  const got = (await call('GET', `/api/recipes/${made.body.id}`)).body;
  assert.strictEqual(got.steps.length, 2);
  assert.strictEqual(got.ingredients[5].always_have, true);
});

test('scaling: double, half, for N servings; units tidy up', async () => {
  const id = (await call('GET', '/api/recipes')).body[0].id;
  const twice = (await call('GET', `/api/recipes/${id}?scale=2`)).body;
  assert.strictEqual(twice.servings, 8);
  // At 1x amounts show as written, not stepped up to another unit.
  const one = (await call('GET', `/api/recipes/${id}`)).body;
  assert.strictEqual(one.ingredients.find((g) => g.name === 'butter').display, '2 tbsp');
  const by = (n) => twice.ingredients.find((g) => g.name === n);
  assert.strictEqual(by('polska sausage').display, '2 lb');
  assert.strictEqual(by('butter').display, '1/4 cup'); // 4 tbsp steps up
  assert.strictEqual(by('salt').display, '2 tsp');
  assert.strictEqual(by('black pepper').display, 'to taste');
  const half = (await call('GET', `/api/recipes/${id}?scale=0.5`)).body;
  assert.strictEqual(half.ingredients.find((g) => g.name === 'butter').display, '3 tsp'.replace('3 tsp', '1 tbsp'));
  const six = (await call('GET', `/api/recipes/${id}?servings=6`)).body;
  assert.strictEqual(six.factor, 1.5);
  assert.strictEqual(six.ingredients.find((g) => g.name === 'polska sausage').display, '1 1/2 lb');
  assert.strictEqual((await call('GET', `/api/recipes/${id}?scale=0`)).status, 400);
});

test('turkey fixture: a range scales both ends', async () => {
  const f = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'docs', 'recipes', 'roasted-turkey-breast.json'), 'utf8'));
  const made = await call('POST', '/api/recipes', f);
  assert.strictEqual(made.status, 201);
  const view = (await call('GET', `/api/recipes/${made.body.id}?scale=2`)).body;
  const butter = view.ingredients.find((g) => g.name === 'unsalted butter');
  assert.strictEqual(butter.display, '1/2 to 3/4 cup');
  assert.strictEqual(butter.check_notes, true); // scales_with: not linear
  assert.deepStrictEqual(view.ingredients.find((g) => g.name === 'chicken broth').alternatives, ['white wine', 'apple cider', 'water']);
  await call('DELETE', `/api/recipes/${made.body.id}`);
});

test('inventory check: have, percent of the container, short, missing, always, expiry', async () => {
  const id = (await call('GET', '/api/recipes')).body.find((r) => r.title.startsWith('Cabbage')).id;
  await addItem({ name: 'Polska sausage', quantity: 1, unit: '14 oz', expiration_date: iso(2) });
  await addItem({ name: 'Salt', quantity: 1, unit: '12 oz' });
  await addItem({ name: 'Butter', quantity: 1, unit: '1 lb', expiration_date: iso(-3) });
  await addItem({ name: 'Onions', quantity: 3, unit: '' });
  const c = (await call('GET', `/api/recipes/${id}/check`)).body;
  const row = (n) => c.rows.find((r) => r.name === n);

  // 1 lb needed, 14 oz on hand: short by 2 oz, and it expires soon.
  assert.strictEqual(row('polska sausage').status, 'short');
  assert.strictEqual(row('polska sausage').expiry, 'soon');
  assert.strictEqual(row('polska sausage').expires_in_days, 2);
  assert.ok(Math.abs(row('polska sausage').usage.used - 16) < 0.01); // in oz, the item's measure
  // 1 tsp of salt from 12 oz: have, and a small share of the container.
  assert.strictEqual(row('salt').status, 'have');
  assert.ok(row('salt').usage.percent_of_package < 5 && row('salt').usage.percent_of_package > 1);
  // Butter is expired: still counted, flagged by days.
  assert.strictEqual(row('butter').status, 'have');
  assert.strictEqual(row('butter').expiry, 'expired');
  assert.strictEqual(row('butter').expires_in_days, -3);
  // "Onions" is the same as "onion" (plural); count against count.
  assert.strictEqual(row('onion').status, 'have');
  assert.strictEqual(row('green cabbage').status, 'missing');
  assert.strictEqual(row('water').status, 'always');
  assert.strictEqual(row('black pepper').status, 'missing'); // to taste, but not in the house
  assert.deepStrictEqual(
    [c.summary.missing, c.summary.short, c.summary.expired, c.summary.expiring],
    [2, 1, 1, 1],
  );
  // Doubled: 2 lb sausage is short by more; scaling is applied.
  const twice = (await call('GET', `/api/recipes/${id}/check?scale=2`)).body;
  assert.ok(twice.rows.find((r) => r.name === 'polska sausage').short_by > 0);
});

test('an alternative in stock satisfies the ingredient and is named', async () => {
  const made = await call('POST', '/api/recipes', {
    title: 'Pan sauce', ingredients: [{ name: 'chicken broth', qty: 1, unit: 'cup', alternatives: ['white wine'] }],
  });
  await addItem({ name: 'White wine', quantity: 1, unit: '750 ml' });
  const c = (await call('GET', `/api/recipes/${made.body.id}/check`)).body;
  assert.strictEqual(c.rows[0].status, 'have');
  assert.strictEqual(c.rows[0].via_alternative, 'white wine');
});

test('a close name is only suggested until the user confirms it', async () => {
  const made = await call('POST', '/api/recipes', { title: 'Topping', ingredients: [{ name: 'whipping cream', qty: 1, unit: 'cup' }] });
  const bread = (await addItem({ name: 'Heavy Whipping Cream', quantity: 1, unit: '32 oz' })).body;
  const before = (await call('GET', `/api/recipes/${made.body.id}/check`)).body.rows[0];
  assert.strictEqual(before.status, 'missing');
  assert.strictEqual(before.suggested[0].id, bread.id);
  const ingId = made.body.ingredients[0].id;
  assert.strictEqual((await call('POST', `/api/recipes/${made.body.id}/ingredients/${ingId}/link`, { item_id: bread.id })).status, 200);
  const after = (await call('GET', `/api/recipes/${made.body.id}/check`)).body.rows[0];
  assert.strictEqual(after.matched.id, bread.id);
  assert.notStrictEqual(after.status, 'missing');
  // The link survives editing the recipe.
  const edited = await call('PUT', `/api/recipes/${made.body.id}`, { title: 'Topping!', ingredients: [{ name: 'Whipping cream', qty: 2, unit: 'cup' }] });
  assert.strictEqual(edited.body.ingredients[0].item_key, 'name:heavy whipping cream');
});

test('missing and short go on the shopping list; skip and repeats are respected', async () => {
  const id = (await call('GET', '/api/recipes')).body.find((r) => r.title.startsWith('Cabbage')).id;
  const out = await call('POST', `/api/recipes/${id}/missing-to-list`, { skip: [] });
  assert.strictEqual(out.status, 200);
  assert.deepStrictEqual(out.body.names.sort(), ['black pepper', 'green cabbage', 'polska sausage']);
  const list = (await call('GET', '/api/trips/list')).body;
  const rows = list.entries || (list.list && list.list.entries) || [];
  const cab = rows.find((e) => e.name === 'green cabbage');
  assert.strictEqual(cab.quantity, 1);
  assert.strictEqual(cab.unit, 'head');
  const sausage = rows.find((e) => e.name === 'polska sausage');
  assert.ok(sausage.quantity > 0 && sausage.quantity <= 2 + 1e-9 && sausage.unit === 'oz' || sausage.unit === 'lb'); // only the shortfall
  const again = await call('POST', `/api/recipes/${id}/missing-to-list`, { skip: [] });
  assert.strictEqual(again.body.added, 0);
  assert.strictEqual(again.body.already.length, 3);
});

test('another household sees and touches none of it', async () => {
  const id = (await call('GET', '/api/recipes')).body[0].id;
  assert.deepStrictEqual((await call('GET', '/api/recipes', undefined, H2)).body, []);
  assert.strictEqual((await call('GET', `/api/recipes/${id}`, undefined, H2)).status, 404);
  assert.strictEqual((await call('PUT', `/api/recipes/${id}`, { title: 'x' }, H2)).status, 404);
  assert.strictEqual((await call('DELETE', `/api/recipes/${id}`, undefined, H2)).status, 404);
  assert.strictEqual((await call('GET', `/api/recipes/${id}/check`, undefined, H2)).status, 404);
  assert.strictEqual((await call('POST', `/api/recipes/${id}/missing-to-list`, {}, H2)).status, 404);
});

test('equivalency per package: the household figure beats the built-in density', async () => {
  const cheese = (await addItem({ name: 'Shredded cheese', quantity: 2, unit: '12 oz' })).body;
  const made = await call('POST', '/api/recipes', { title: 'Mac', ingredients: [{ name: 'shredded cheese', qty: 3, unit: 'cup' }] });
  const check = async (scale = 1) => (await call('GET', `/api/recipes/${made.body.id}/check?scale=${scale}`)).body.rows[0];
  // No equivalency: table density for "cheese" (0.45 g/ml) -> 3 cups is about 11.4 oz.
  const plain = await check();
  assert.ok(plain.usage.used > 11 && plain.usage.used < 12, `table: ${plain.usage.used}`);
  // Label says 2 cups per bag: 12 oz / 2 cup, so 3 cups = 18 oz of the 24 oz on hand.
  const set = await call('PATCH', `/api/items/${cheese.id}`, { equiv_qty: 2, equiv_unit: 'cups' });
  assert.strictEqual(set.status, 200);
  assert.strictEqual(set.body.equiv_unit, 'cup');
  const row = await check();
  assert.ok(Math.abs(row.usage.used - 18) < 0.05, `equiv: ${row.usage.used}`);
  assert.strictEqual(row.status, 'have');
  assert.ok(Math.abs(row.usage.percent_of_package - 150) < 0.5); // 1.5 bags
  // Per package, not for the lot: 2 bags = 4 cups. 5 cups is short.
  assert.strictEqual((await check(5 / 3)).status, 'short');
  // Bad input is refused; clearing both removes it.
  assert.strictEqual((await call('PATCH', `/api/items/${cheese.id}`, { equiv_qty: 2, equiv_unit: 'bag' })).status, 400);
  assert.strictEqual((await call('PATCH', `/api/items/${cheese.id}`, { equiv_qty: -1 })).status, 400);
  const cleared = await call('PATCH', `/api/items/${cheese.id}`, { equiv_qty: null, equiv_unit: '' });
  assert.deepStrictEqual([cleared.body.equiv_qty, cleared.body.equiv_unit], [null, null]);
});

test('several sources for one ingredient: bottle and lemons, each with its own share', async () => {
  await addItem({ name: 'Lemon juice', quantity: 1, unit: '10 oz', expiration_date: iso(90) });
  await addItem({ name: 'Lemons', quantity: 3, unit: '', expiration_date: iso(4) });
  const bad = await call('POST', '/api/recipes', { title: 'x', ingredients: [{ name: 'lemon juice', qty: 1, unit: 'cup', sources: [{ item_key: 'name:lemons', from_qty: 3, from_unit: 'tbsp' }] }] });
  assert.strictEqual(bad.status, 400); // a conversion needs both sides
  const made = await call('POST', '/api/recipes', {
    title: 'Lemonade', ingredients: [{ name: 'lemon juice', qty: 1, unit: 'cup', sources: [{ item_key: 'name:lemons', from_qty: 3, from_unit: 'tbsp', to_qty: 1, to_unit: '' }] }],
  });
  assert.strictEqual(made.status, 201);
  assert.deepStrictEqual(made.body.ingredients[0].sources, [{ item_key: 'name:lemons', from_qty: 3, from_unit: 'tbsp', to_qty: 1, to_unit: '' }]);
  const row = (await call('GET', `/api/recipes/${made.body.id}/check`)).body.rows[0];
  assert.strictEqual(row.supply.length, 2);
  // Soonest to expire first: lemons (4 days), then the bottle.
  assert.deepStrictEqual(row.supply.map((s) => s.name), ['Lemons', 'Lemon juice']);
  const [lemons, bottle] = row.supply;
  assert.ok(Math.abs(lemons.have - 9 / 16) < 0.001); // 3 x 3 tbsp, in cups
  assert.ok(bottle.have > 1.1 && bottle.have < 1.2); // 10 oz of juice, in cups
  assert.strictEqual(row.status, 'have');
  assert.strictEqual(row.expires_in_days, 4);
  // Two cups: together they are not enough.
  const twice = (await call('GET', `/api/recipes/${made.body.id}/check?scale=2`)).body.rows[0];
  assert.strictEqual(twice.status, 'short');
  assert.ok(twice.short_by > 0.2 && twice.short_by < 0.4);
  // Lemons alone (no bottle in the house) still count; not "missing".
  const solo = await call('POST', '/api/recipes', { title: 'Zest', ingredients: [{ name: 'fresh juice', qty: 3, unit: 'tbsp', sources: [{ item_key: 'name:lemons', from_qty: 3, from_unit: 'tbsp', to_qty: 1, to_unit: '' }] }] });
  const sr = (await call('GET', `/api/recipes/${solo.body.id}/check`)).body.rows[0];
  assert.strictEqual(sr.status, 'have');
  assert.strictEqual(sr.supply.length, 1);
});

test('any brand vs this brand only: butter', async () => {
  db.prepare("DELETE FROM items WHERE household_id = 1 AND name = 'Butter'").run(); // an earlier test's plain butter
  const kg = (await addItem({ name: 'Kerrygold Irish Butter', quantity: 1, unit: '8 oz' }, H2)).body; // other household: must never count
  const pf = (await addItem({ name: 'Prairie Farms Butter', quantity: 1, unit: '1 lb' })).body;
  await addItem({ name: 'Peanut butter', quantity: 1, unit: '16 oz' });
  const any = await call('POST', '/api/recipes', { title: 'Cookies', ingredients: [{ name: 'butter', qty: 4, unit: 'tbsp' }] });
  const check = async (id) => (await call('GET', `/api/recipes/${id}/check`)).body.rows[0];
  // Nothing is named just "butter": not counted, but offered (peanut butter too: the user decides).
  const first = await check(any.body.id);
  assert.strictEqual(first.status, 'missing');
  assert.deepStrictEqual(first.suggested.map((x) => x.name).sort(), ['Peanut butter', 'Prairie Farms Butter']);
  // Accept Prairie Farms: it counts, peanut butter is still only a suggestion.
  const ingId = any.body.ingredients[0].id;
  assert.strictEqual((await call('POST', `/api/recipes/${any.body.id}/ingredients/${ingId}/accept`, { item_id: pf.id })).status, 200);
  assert.strictEqual((await call('POST', `/api/recipes/${any.body.id}/ingredients/${ingId}/accept`, { item_id: pf.id })).status, 200); // twice is fine
  assert.strictEqual((await call('POST', `/api/recipes/${any.body.id}/ingredients/${ingId}/accept`, { item_id: 99999 })).status, 404);
  const second = await check(any.body.id);
  assert.strictEqual(second.status, 'have');
  assert.deepStrictEqual(second.supply.map((x) => x.name), ['Prairie Farms Butter']);
  assert.deepStrictEqual(second.suggested.map((x) => x.name), ['Peanut butter']);
  assert.strictEqual((await call('GET', `/api/recipes/${any.body.id}`)).body.ingredients[0].sources.length, 1);

  // This brand only: Kerrygold. Not in this household, so Prairie Farms doesn't stand in.
  const only = await call('POST', '/api/recipes', {
    title: 'Shortbread', ingredients: [{ name: 'Kerrygold Irish Butter', item_key: 'name:kerrygold irish butter', brand_only: true, qty: 4, unit: 'tbsp' }],
  });
  assert.strictEqual(only.body.ingredients[0].brand_only, true);
  const o1 = await check(only.body.id);
  assert.strictEqual(o1.status, 'missing');
  assert.deepStrictEqual(o1.suggested, []);
  await addItem({ name: 'Kerrygold Irish Butter', quantity: 1, unit: '8 oz' });
  assert.strictEqual((await check(only.body.id)).status, 'have');
  // brand_only without a product to pin is just an ordinary ingredient.
  const loose = await call('POST', '/api/recipes', { title: 'x', ingredients: [{ name: 'butter', brand_only: true, qty: 1, unit: 'tbsp' }] });
  assert.strictEqual(loose.body.ingredients[0].brand_only, false);
  assert.ok(kg.id);
});

test('real cloves or minced garlic from a jar: 1 clove = 1 tsp', async () => {
  await addItem({ name: 'Minced garlic', quantity: 1, unit: '4.5 oz' });
  const made = await call('POST', '/api/recipes', {
    title: 'Scampi', ingredients: [{ name: 'garlic', qty: 3, unit: 'clove', sources: [{ item_key: 'name:minced garlic', from_qty: 1, from_unit: 'clove', to_qty: 1, to_unit: 'tsp' }] }],
  });
  const row = (await call('GET', `/api/recipes/${made.body.id}/check`)).body.rows[0];
  assert.strictEqual(row.supply.length, 1);
  // 4.5 oz of minced garlic is about 43 tsp (0.6 g/ml), so about 43 cloves' worth.
  assert.ok(row.supply[0].have > 40 && row.supply[0].have < 46, `cloves: ${row.supply[0].have}`);
  assert.strictEqual(row.status, 'have');
  // Same amount and unit on both sides (the default for a new source) is a plain 1:1 for butter-like items.
  await addItem({ name: 'Garlic bulb', quantity: 2, unit: '' });
  const same = await call('POST', '/api/recipes', {
    title: 'Roast', ingredients: [{ name: 'garlic', qty: 3, unit: 'clove', sources: [{ item_key: 'name:garlic bulb', from_qty: 3, from_unit: 'clove', to_qty: 3, to_unit: 'clove' }] }],
  });
  const r2 = (await call('GET', `/api/recipes/${same.body.id}/check`)).body.rows[0];
  assert.strictEqual(r2.supply[0].have, 2);
});

test('deleting a recipe removes its ingredients', async () => {
  const made = await call('POST', '/api/recipes', { title: 'Temp', ingredients: [{ name: 'x', qty: 1, unit: '' }] });
  assert.strictEqual((await call('DELETE', `/api/recipes/${made.body.id}`)).status, 204);
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM recipe_ingredients WHERE recipe_id = ?').get(made.body.id).n, 0);
});

test('a substitution note is added while cooking, survives an edit, and stays in its household', async () => {
  const made = (await call('POST', '/api/recipes', { ...CABBAGE, title: 'Sub note recipe' })).body;
  const ing = made.ingredients[0];
  assert.strictEqual(ing.sub_note, null);
  const set = await call('POST', `/api/recipes/${made.id}/ingredients/${ing.id}/sub`, { note: '  turkey kielbasa ' });
  assert.strictEqual(set.body.sub_note, 'turkey kielbasa');
  // The edit form doesn't send sub_note; it must still be there afterwards.
  const edited = (await call('PUT', `/api/recipes/${made.id}`, { ...CABBAGE, title: 'Sub note recipe' })).body;
  assert.strictEqual(edited.ingredients[0].sub_note, 'turkey kielbasa');
  assert.strictEqual((await call('POST', `/api/recipes/${made.id}/ingredients/${edited.ingredients[0].id}/sub`, { note: '' }, H2)).status, 404);
  const cleared = await call('POST', `/api/recipes/${made.id}/ingredients/${edited.ingredients[0].id}/sub`, { note: '' });
  assert.strictEqual(cleared.body.sub_note, null);
});

// A 1x1 PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const putImage = (id, body, type = 'image/png', headers = {}) => fetch(`${base}/api/recipes/${id}/image`, { method: 'PUT', headers: { 'Content-Type': type, ...headers }, body });

test('a recipe photo is stored, shown to its household only, checked by content, and goes with the recipe', async () => {
  const made = (await call('POST', '/api/recipes', { ...CABBAGE, title: 'Photo recipe' })).body;
  assert.strictEqual(made.has_image, false);
  assert.strictEqual((await fetch(`${base}/api/recipes/${made.id}/image`)).status, 404);
  assert.strictEqual((await putImage(made.id, Buffer.from('not a picture at all'))).status, 400);
  assert.strictEqual((await putImage(made.id, PNG, 'image/png', { 'x-test-household': '2' })).status, 404);
  assert.strictEqual((await putImage(made.id, PNG)).status, 200);
  const got = await fetch(`${base}/api/recipes/${made.id}/image`);
  assert.strictEqual(got.headers.get('content-type'), 'image/png');
  assert.ok(Buffer.from(await got.arrayBuffer()).equals(PNG));
  assert.strictEqual((await fetch(`${base}/api/recipes/${made.id}/image`, { headers: { 'x-test-household': '2' } })).status, 404);
  assert.strictEqual((await call('GET', `/api/recipes/${made.id}`)).body.has_image, true);
  // Editing the recipe keeps its photo.
  await call('PUT', `/api/recipes/${made.id}`, { ...CABBAGE, title: 'Photo recipe' });
  assert.strictEqual((await call('GET', `/api/recipes/${made.id}`)).body.has_image, true);
  assert.strictEqual((await call('DELETE', `/api/recipes/${made.id}/image`)).status, 204);
  assert.strictEqual((await call('GET', `/api/recipes/${made.id}`)).body.has_image, false);
  await putImage(made.id, PNG);
  await call('DELETE', `/api/recipes/${made.id}`);
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM recipe_images WHERE recipe_id = ?').get(made.id).n, 0);
});

// --- Cooked it ----------------------------------------------------------------

const getItem = async (id, h) => (await call('GET', `/api/items/${id}`, undefined, h)).body;
async function cookRecipe(ings) {
  const made = (await call('POST', '/api/recipes', { title: 'Cook test', servings: 4, steps: ['x'], ingredients: ings })).body;
  return made;
}

test('cooked it: a sized bag loses a fraction, a jug lowers its open level, eggs lose whole units', async () => {
  const bag = (await addItem({ name: 'Flour ck', quantity: 2, unit: '32 oz' })).body; // 64 oz
  const jug = (await addItem({ name: 'Milk ck', quantity: 2, unit: '128 floz', tracking_mode: 'fill_level', fill_percent: 50 })).body; // 1.5 jugs
  const eggs = (await addItem({ name: 'Eggs ck', quantity: 12, unit: '' })).body;
  const r = await cookRecipe([
    { name: 'flour ck', qty: 1, unit: 'lb' },          // 16 oz = half a 32 oz bag
    { name: 'milk ck', qty: 2, unit: 'cup' },          // 16 floz of 128 = 12.5%
    { name: 'eggs ck', qty: 3, unit: '' },
  ]);
  const [gf, gm, ge] = r.ingredients;
  const uses = [
    { ingredient_id: gf.id, item_id: bag.id, amount: 1 },
    { ingredient_id: gm.id, item_id: jug.id, amount: 2 },
    { ingredient_id: ge.id, item_id: eggs.id, amount: 3 },
  ];
  // Preview first: nothing changes.
  const dry = (await call('POST', `/api/recipes/${r.id}/cooked?dry=1`, { uses })).body;
  assert.deepStrictEqual(dry.results.map((x) => x.status), ['ok', 'ok', 'ok']);
  assert.strictEqual((await getItem(bag.id)).quantity, 2);
  const done = (await call('POST', `/api/recipes/${r.id}/cooked`, { uses })).body;
  assert.ok(done.cooked_id);
  assert.strictEqual((await getItem(bag.id)).quantity, 1.5);
  const j = await getItem(jug.id);
  assert.strictEqual(j.quantity, 2);
  assert.strictEqual(j.fill_percent, 38); // 1.5 jugs - 0.125 = 1.375 -> open one at 37.5%
  assert.strictEqual((await getItem(eggs.id)).quantity, 9);
  // Undo puts it all back.
  const undone = (await call('POST', `/api/recipes/cooked/${done.cooked_id}/undo`)).body;
  assert.strictEqual(undone.restored.length, 3);
  assert.strictEqual((await getItem(bag.id)).quantity, 2);
  assert.strictEqual((await getItem(jug.id)).fill_percent, 50);
  assert.strictEqual((await getItem(eggs.id)).quantity, 12);
  assert.strictEqual((await call('POST', `/api/recipes/cooked/${done.cooked_id}/undo`)).body.already, true);
});

test('cooked it: using the last of an item uses it up; tiny amounts wait for a yes; units that cannot compare change nothing', async () => {
  const salt = (await addItem({ name: 'Salt ck', quantity: 1, unit: '26 oz' })).body;
  const oil = (await addItem({ name: 'Oil ck', quantity: 1, unit: '16 floz' })).body;
  const can = (await addItem({ name: 'Beans ck', quantity: 2, unit: 'can' })).body;
  const r = await cookRecipe([
    { name: 'salt ck', qty: 1, unit: 'tsp' },   // ~6 g of 737 g: under 3%
    { name: 'oil ck', qty: 2, unit: 'cup' },    // 16 floz is 2 cups: all of it
    { name: 'beans ck', qty: 1, unit: 'cup' },  // a counted can against a cup: cannot compare
  ]);
  const [gs, go, gb] = r.ingredients;
  const uses = [
    { ingredient_id: gs.id, item_id: salt.id, amount: 1 },
    { ingredient_id: go.id, item_id: oil.id, amount: 2 },
    { ingredient_id: gb.id, item_id: can.id, amount: 1 },
  ];
  const first = (await call('POST', `/api/recipes/${r.id}/cooked`, { uses })).body;
  assert.deepStrictEqual(first.results.map((x) => x.status), ['tiny', 'ok', 'cant_compare']);
  assert.strictEqual((await getItem(salt.id)).quantity, 1);
  const oilNow = await getItem(oil.id);
  assert.strictEqual(oilNow.status, 'consumed');
  assert.strictEqual((await getItem(can.id)).quantity, 2);
  // Asked for the tiny one: now it is taken.
  const again = (await call('POST', `/api/recipes/${r.id}/cooked`, { uses: [{ ...uses[0], include: true }] })).body;
  assert.strictEqual(again.results[0].status, 'ok');
  assert.ok((await getItem(salt.id)).quantity < 1);
});

test('cooked it: an item changed since is left alone on undo; another household cannot use or undo', async () => {
  const sugar = (await addItem({ name: 'Sugar ck', quantity: 10, unit: '' })).body;
  const r = await cookRecipe([{ name: 'sugar ck', qty: 2, unit: '' }]);
  const g = r.ingredients[0];
  const uses = [{ ingredient_id: g.id, item_id: sugar.id, amount: 2 }];
  assert.strictEqual((await call('POST', `/api/recipes/${r.id}/cooked`, { uses }, H2)).status, 404);
  const done = (await call('POST', `/api/recipes/${r.id}/cooked`, { uses })).body;
  assert.strictEqual((await getItem(sugar.id)).quantity, 8);
  assert.strictEqual((await call('POST', `/api/recipes/cooked/${done.cooked_id}/undo`, undefined, H2)).status, 404);
  await call('POST', `/api/items/${sugar.id}/consume`, { quantity: 1 }); // used elsewhere afterwards
  const undone = (await call('POST', `/api/recipes/cooked/${done.cooked_id}/undo`)).body;
  assert.strictEqual(undone.restored.length, 0);
  assert.strictEqual(undone.skipped.length, 1);
  assert.strictEqual((await getItem(sugar.id)).quantity, 7);
  // Items outside the household are refused as not found, not changed.
  const other = (await addItem({ name: 'Other ck', quantity: 5, unit: '' }, H2)).body;
  const sneaky = (await call('POST', `/api/recipes/${r.id}/cooked`, { uses: [{ ingredient_id: g.id, item_id: other.id, amount: 1 }] })).body;
  assert.strictEqual(sneaky.results[0].status, 'not_found');
  assert.strictEqual((await getItem(other.id, H2)).quantity, 5);
});

test('cooked it: "track by percent" converts a counted bag first, and undo converts it back', async () => {
  const bag = (await addItem({ name: 'Rice pct', quantity: 1.5, unit: '32 oz' })).body; // counted, 1.5 bags
  const r = await cookRecipe([{ name: 'rice pct', qty: 8, unit: 'oz' }]); // a quarter of a bag
  const g = r.ingredients[0];
  const plain = (await call('POST', `/api/recipes/${r.id}/cooked?dry=1`, { uses: [{ ingredient_id: g.id, item_id: bag.id, amount: 8 }] })).body.results[0];
  assert.strictEqual(plain.sized, true);
  assert.strictEqual(plain.tracking, 'count');
  const done = (await call('POST', `/api/recipes/${r.id}/cooked`, { uses: [{ ingredient_id: g.id, item_id: bag.id, amount: 8, track_percent: true }] })).body;
  assert.strictEqual(done.results[0].converted, true);
  const now = await getItem(bag.id);
  assert.strictEqual(now.tracking_mode, 'fill_level');
  assert.strictEqual(now.quantity, 2);      // 1.5 - 0.25 = 1.25 bags: one full + the open one at 25%
  assert.strictEqual(now.fill_percent, 25);
  await call('POST', `/api/recipes/cooked/${done.cooked_id}/undo`);
  const back = await getItem(bag.id);
  assert.strictEqual(back.tracking_mode, 'count');
  assert.strictEqual(back.quantity, 1.5);
});

test('cooked it: adjusting what is really left stays part of the cook, and is refused once the item changed', async () => {
  const jug = (await addItem({ name: 'Broth adj', quantity: 1, unit: '32 floz', tracking_mode: 'fill_level', fill_percent: 100 })).body;
  const r = await cookRecipe([{ name: 'broth adj', qty: 4, unit: 'cup' }]); // all 32 floz: the math says used up
  const g = r.ingredients[0];
  const done = (await call('POST', `/api/recipes/${r.id}/cooked`, { uses: [{ ingredient_id: g.id, item_id: jug.id, amount: 4 }] })).body;
  assert.strictEqual((await getItem(jug.id)).status, 'consumed');
  assert.strictEqual((await call('POST', `/api/recipes/cooked/${done.cooked_id}/adjust`, { item_id: jug.id, quantity: -1 })).status, 400);
  assert.strictEqual((await call('POST', `/api/recipes/cooked/${done.cooked_id}/adjust`, { item_id: jug.id, quantity: 1, fill_percent: 10 }, H2)).status, 404);
  const adj = await call('POST', `/api/recipes/cooked/${done.cooked_id}/adjust`, { item_id: jug.id, quantity: 1, fill_percent: 10 });
  assert.strictEqual(adj.status, 200);
  const left = await getItem(jug.id);
  assert.deepStrictEqual([left.status, left.quantity, left.fill_percent], ['active', 1, 10]);
  // Still undoable as one step, back to the original.
  const undone = (await call('POST', `/api/recipes/cooked/${done.cooked_id}/undo`)).body;
  assert.strictEqual(undone.restored.length, 1);
  assert.strictEqual((await getItem(jug.id)).fill_percent, 100);
  // Once the item is touched elsewhere, adjusting is refused.
  const jug2 = (await addItem({ name: 'Broth adj2', quantity: 2, unit: '32 floz', tracking_mode: 'fill_level', fill_percent: 100 })).body;
  const r2 = await cookRecipe([{ name: 'broth adj2', qty: 1, unit: 'cup' }]);
  const d2 = (await call('POST', `/api/recipes/${r2.id}/cooked`, { uses: [{ ingredient_id: r2.ingredients[0].id, item_id: jug2.id, amount: 1 }] })).body;
  await call('POST', `/api/items/${jug2.id}/consume`, { quantity: 1 });
  assert.strictEqual((await call('POST', `/api/recipes/cooked/${d2.cooked_id}/adjust`, { item_id: jug2.id, quantity: 1 })).status, 409);
});
