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

// --- Cooked it: review, deduct, undo (src/cooking.js) ---------------------------

const getItem = async (id) => (await call('GET', `/api/items/${id}`)).body;
const makeRecipe = async (ingredients, extra = {}) =>
  (await call('POST', '/api/recipes', { title: 'Cook test', servings: 4, steps: ['Cook.'], ingredients, ...extra })).body;

test('cooked it: a sized item loses a fraction of a package, with the real number in the review', async () => {
  const flour = (await addItem({ name: 'Cook Flour', quantity: 2, unit: '5 lb', tracking_mode: 'count' })).body;
  const r = await makeRecipe([{ name: 'cook flour', qty: 2, unit: 'cup' }]);
  const plan = (await call('POST', `/api/recipes/${r.id}/cook-plan?scale=1`, {})).body;
  assert.strictEqual(plan.lines.length, 1);
  const l = plan.lines[0];
  assert.strictEqual(l.item_id, flour.id);
  assert.ok(l.exact > 0.09 && l.exact < 0.13, `2 cups of flour is about a tenth of a 5 lb bag, got ${l.exact}`);
  const done = await call('POST', `/api/recipes/${r.id}/cooked?scale=1`, { lines: [{ item_id: flour.id, deduct: l.deduct }] });
  assert.strictEqual(done.status, 200);
  const now = await getItem(flour.id);
  assert.ok(Math.abs(now.quantity - (2 - l.deduct)) < 0.002);
  const hist = (await call('GET', `/api/items/${flour.id}/history`)).body;
  assert.ok(hist.some((e) => e.event_type === 'consumed' && e.detail.title === 'Cook test' && e.detail.recipe_id === r.id));
});

test('cooked it: tiny amounts are flagged; skip, round up and a typed value all work', async () => {
  const salt = (await addItem({ name: 'Cook Salt', quantity: 1, unit: '26 oz' })).body;
  const r = await makeRecipe([{ name: 'cook salt', qty: 1, unit: 'tsp' }]);
  const l = (await call('POST', `/api/recipes/${r.id}/cook-plan`, {})).body.lines[0];
  assert.strictEqual(l.tiny, true);
  assert.strictEqual(l.round_up, 1);
  assert.strictEqual(l.per_package, 26);
  assert.strictEqual(l.measure_unit, 'oz');
  // skipped: 0 changes nothing, and is refused as empty
  const skipped = await call('POST', `/api/recipes/${r.id}/cooked`, { lines: [{ item_id: salt.id, deduct: 0 }] });
  assert.strictEqual(skipped.status, 409);
  assert.strictEqual((await getItem(salt.id)).quantity, 1);
  // typed value
  await call('POST', `/api/recipes/${r.id}/cooked`, { lines: [{ item_id: salt.id, deduct: 0.25 }] });
  assert.strictEqual((await getItem(salt.id)).quantity, 0.75);
  // round up takes the rest of the package
  await call('POST', `/api/recipes/${r.id}/cooked`, { lines: [{ item_id: salt.id, deduct: 1 }] });
  const gone = await getItem(salt.id);
  assert.strictEqual(gone.quantity, 0);
  assert.strictEqual(gone.status, 'consumed');
});

test('cooked it: first ticked source is used up, then part of the next', async () => {
  const a = (await addItem({ name: 'Cook Stock A', quantity: 1, unit: '8 oz', expiration_date: iso(2) })).body;
  const b = (await addItem({ name: 'Cook Stock B', quantity: 1, unit: '8 oz', expiration_date: iso(9) })).body;
  const r = await makeRecipe([{ name: 'cook stock a', qty: 12, unit: 'oz' }]);
  await call('POST', `/api/recipes/${r.id}/ingredients/${r.ingredients[0].id}/accept`, { item_id: b.id });
  const plan = (await call('POST', `/api/recipes/${r.id}/cook-plan`, { using: { [r.ingredients[0].id]: [a.id, b.id] } })).body;
  const byItem = Object.fromEntries(plan.lines.map((l) => [l.item_id, l]));
  assert.strictEqual(byItem[a.id].exact, 1);
  assert.strictEqual(byItem[b.id].exact, 0.5);
  assert.strictEqual(byItem[a.id].after.status, 'consumed');
  assert.strictEqual(byItem[b.id].after.quantity, 0.5);
});

test('cooked it: counted things round up to whole units', async () => {
  const lemons = (await addItem({ name: 'Cook Lemon', quantity: 3, unit: '' })).body;
  const r = await makeRecipe([{ name: 'cook lemon', qty: 1.5, unit: '' }]);
  const l = (await call('POST', `/api/recipes/${r.id}/cook-plan`, {})).body.lines[0];
  assert.strictEqual(l.counted, true);
  assert.strictEqual(l.deduct, 2);
  await call('POST', `/api/recipes/${r.id}/cooked`, { lines: [{ item_id: lemons.id, deduct: l.deduct }] });
  assert.strictEqual((await getItem(lemons.id)).quantity, 1);
});

test('cooked it: a fill-level item lowers the open unit and rolls to the next', async () => {
  const milk = (await addItem({ name: 'Cook Milk', quantity: 2, unit: '1 gal', tracking_mode: 'fill_level', fill_percent: 20 })).body;
  // 2 jugs, the open one at 20%: 1.2 jugs held. 3 cups (18.75%) stays inside the open jug.
  const small = await makeRecipe([{ name: 'cook milk', qty: 3, unit: 'cup' }]);
  const s = (await call('POST', `/api/recipes/${small.id}/cook-plan`, {})).body.lines[0];
  assert.ok(Math.abs(s.exact - 0.1875) < 0.001);
  assert.deepStrictEqual([s.after.quantity, s.after.fill_percent], [2, 1]);
  // 6 cups (37.5%) uses up the open jug and starts the full one at 82.5%.
  const r = await makeRecipe([{ name: 'cook milk', qty: 6, unit: 'cup' }]);
  const l = (await call('POST', `/api/recipes/${r.id}/cook-plan`, {})).body.lines[0];
  assert.strictEqual(l.after.quantity, 1);
  assert.ok(l.after.fill_percent >= 82 && l.after.fill_percent <= 83, `got ${l.after.fill_percent}`);
  await call('POST', `/api/recipes/${r.id}/cooked`, { lines: [{ item_id: milk.id, deduct: l.deduct }] });
  const now = await getItem(milk.id);
  assert.strictEqual(now.quantity, 1);
  assert.ok(now.fill_percent >= 82 && now.fill_percent <= 83);
});

test('cooked it can be undone as one step; an item changed since is left alone', async () => {
  const x = (await addItem({ name: 'Cook Undo X', quantity: 4, unit: '' })).body;
  const y = (await addItem({ name: 'Cook Undo Y', quantity: 4, unit: '' })).body;
  const r = await makeRecipe([{ name: 'cook undo x', qty: 1, unit: '' }, { name: 'cook undo y', qty: 1, unit: '' }]);
  const done = (await call('POST', `/api/recipes/${r.id}/cooked`, { lines: [{ item_id: x.id, deduct: 1 }, { item_id: y.id, deduct: 2 }] })).body;
  assert.strictEqual((await getItem(x.id)).quantity, 3);
  assert.strictEqual((await getItem(y.id)).quantity, 2);
  await call('PATCH', `/api/items/${y.id}`, { quantity: 9 }); // someone fixed the count meanwhile
  const undone = await call('POST', `/api/recipes/cooked/${done.event_id}/undo`, {});
  assert.deepStrictEqual(undone.body.restored, ['Cook Undo X']);
  assert.deepStrictEqual(undone.body.skipped, ['Cook Undo Y']);
  assert.strictEqual((await getItem(x.id)).quantity, 4);
  assert.strictEqual((await getItem(y.id)).quantity, 9);
  assert.strictEqual((await call('POST', `/api/recipes/cooked/${done.event_id}/undo`, {})).status, 400);
});

test('cooked it: another household cannot cook or undo', async () => {
  const x = (await addItem({ name: 'Cook Private', quantity: 2, unit: '' })).body;
  const r = await makeRecipe([{ name: 'cook private', qty: 1, unit: '' }]);
  const done = (await call('POST', `/api/recipes/${r.id}/cooked`, { lines: [{ item_id: x.id, deduct: 1 }] })).body;
  assert.strictEqual((await call('POST', `/api/recipes/${r.id}/cooked`, { lines: [{ item_id: x.id, deduct: 1 }] }, H2)).status, 404);
  assert.strictEqual((await call('POST', `/api/recipes/cooked/${done.event_id}/undo`, {}, H2)).status, 404);
  assert.strictEqual((await call('POST', `/api/recipes/${r.id}/cooked`, { lines: [{ item_id: 'x', deduct: 1 }] })).status, 400);
});
