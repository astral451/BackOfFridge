// Unit parsing and conversion, the volume <-> weight bridge, and how much of
// a container an ingredient uses (src/units.js). Run from server/: npm test
const { test } = require('node:test');
const assert = require('node:assert');
const u = require('../src/units');

const near = (a, b, tol = 0.02) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} not near ${b}`);

test('unit words normalize, counts singularize', () => {
  assert.strictEqual(u.normalizeUnit('Tablespoons'), 'tbsp');
  assert.strictEqual(u.normalizeUnit('T'), 'tbsp');
  assert.strictEqual(u.normalizeUnit('tsp.'.replace('.', '')), 'tsp');
  assert.strictEqual(u.normalizeUnit('fl oz'), 'floz');
  assert.strictEqual(u.normalizeUnit('Cloves'), 'clove');
  assert.strictEqual(u.normalizeUnit(''), '');
  assert.strictEqual(u.dimension('lb'), 'weight');
  assert.strictEqual(u.dimension('cup'), 'volume');
  assert.strictEqual(u.dimension('clove'), 'count');
});

test('plain conversions: grams -> oz and ml -> fl oz, none across dimensions', () => {
  near(u.convert(340, 'g', 'oz'), 12.0);
  near(u.convert(237, 'ml', 'floz'), 8.01);
  near(u.convert(1, 'lb', 'oz'), 16);
  near(u.convert(3, 'tsp', 'tbsp'), 1);
  assert.strictEqual(u.convert(1, 'cup', 'oz'), null);
  assert.strictEqual(u.convert(1, 'clove', 'oz'), null);
});

test('volume <-> weight uses a density when one is known', () => {
  near(u.convertWithDensity(1, 'cup', 'oz', u.densityFor('all-purpose flour')), 4.5, 0.06);
  assert.strictEqual(u.convertWithDensity(1, 'cup', 'oz', null), null);
  assert.strictEqual(u.densityFor('Sea salt'), 1.0);
  assert.strictEqual(u.densityFor('kosher salt'), 0.6); // longest phrase wins
  assert.strictEqual(u.densityFor('mystery thing'), null);
});

test('package sizes parse from the unit text', () => {
  assert.deepStrictEqual(u.parseSize('12 oz'), { count: 1, amount: 12, unit: 'oz' });
  assert.deepStrictEqual(u.parseSize('12 x 12 fl oz'), { count: 12, amount: 12, unit: 'floz' });
  assert.deepStrictEqual(u.parseSize('237 ml'), { count: 1, amount: 237, unit: 'ml' });
  assert.strictEqual(u.parseSize('cans'), null);
  assert.strictEqual(u.parseSize(''), null);
});

test('what an item holds: sized packages, bare measures and fill level', () => {
  assert.deepStrictEqual(u.stockAmount({ unit: '12 oz', quantity: 2 }), { amount: 24, unit: 'oz', per_package: 12, packages: 2 });
  assert.strictEqual(u.stockAmount({ unit: 'oz', quantity: 12 }).amount, 12);
  const fl = u.stockAmount({ unit: '1 gal', quantity: 2, tracking_mode: 'fill_level', fill_percent: 40 });
  near(fl.packages, 1.4);
  assert.strictEqual(u.stockAmount({ unit: 'cans', quantity: 3 }), null);
});

test('2 tbsp of salt from a 12 oz container: ounces and percent used', () => {
  const r = u.usage({ qty: 2, unit: 'tbsp', name: 'sea salt' }, { name: 'Salt', unit: '12 oz', quantity: 1 });
  near(r.used, 1.2, 0.08);
  near(r.percent_of_package, 10, 0.08);
  assert.strictEqual(r.enough, true);
  // Grams on the barcode, tablespoons in the recipe.
  const g = u.usage({ qty: 2, unit: 'tbsp', name: 'salt' }, { name: 'Salt', unit: '340 g', quantity: 1 });
  near(g.used, 34, 0.1);
  // Not enough left: 3 cups of flour from half of a 5 lb bag... 
  const f = u.usage({ qty: 20, unit: 'cup', name: 'flour' }, { name: 'Flour', unit: '5 lb', quantity: 1 });
  assert.strictEqual(f.enough, false);
  // No density, no guess.
  assert.strictEqual(u.usage({ qty: 1, unit: 'cup', name: 'mystery' }, { name: 'Mystery', unit: '8 oz', quantity: 1 }), null);
  // An override density is used.
  assert.ok(u.usage({ qty: 1, unit: 'cup', name: 'mystery' }, { name: 'Mystery', unit: '8 oz', quantity: 1 }, 0.5));
});

test('quantities read like a cook wrote them', () => {
  assert.strictEqual(u.formatQty(0.5), '1/2');
  assert.strictEqual(u.formatQty(1.3333), '1 1/3');
  assert.strictEqual(u.formatQty(2), '2');
  assert.strictEqual(u.formatQty(2.999), '3');
  assert.deepStrictEqual(u.tidy(3, 'tsp'), { qty: 1, unit: 'tbsp' });
  assert.deepStrictEqual(u.tidy(4, 'tbsp'), { qty: 0.25, unit: 'cup' });
  assert.deepStrictEqual(u.tidy(0.5, 'tbsp'), { qty: 1.5, unit: 'tsp' });
});

test('chocolate chips are not treated like milk, and common spices have a density', () => {
  assert.strictEqual(u.densityFor('Milk Chocolate Chips'), 0.72);
  assert.strictEqual(u.densityFor('semi-sweet chocolate chips'), 0.72);
  assert.ok(u.densityFor('ground nutmeg') > 0);
  assert.strictEqual(u.densityFor('milk'), 1.03);
});
