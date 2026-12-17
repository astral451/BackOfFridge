// Pasted-text recipe import (public/recipe-text.js), checked on a real
// website recipe saved in docs/recipes/great-pumpkin-pie.txt.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const rt = require('../../public/recipe-text.js');

const pie = rt.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'docs', 'recipes', 'great-pumpkin-pie.txt'), 'utf8'));

test('pasted pie: title, servings, source, and no review junk', () => {
  assert.strictEqual(pie.title, 'The Great Pumpkin Pie Recipe');
  assert.strictEqual(pie.servings, 8);
  assert.strictEqual(pie.source, 'Sally McKenney');
  assert.ok(!/Stars|reviews/.test(pie.notes));
  assert.ok(pie.notes.startsWith('Bursting with flavor'));
});

test('pasted pie: 17 ingredients, group headings skipped, steps renumbered with blanks dropped', () => {
  assert.strictEqual(pie.ingredients.length, 17);
  assert.ok(!pie.ingredients.some((g) => /^(Sugared Cranberries|Pumpkin Pie)$/.test(g.name)));
  assert.strictEqual(pie.steps.length, 10);
  assert.ok(pie.steps.every((s) => !/^\d+\./.test(s)));
});

test('ingredient lines: fractions, "and", units, metric notes, plain lines', () => {
  const p = rt.parseIngredient;
  assert.deepStrictEqual(p('\t•\t1 and 1/4 cups (250g) granulated sugar, divided'),
    { name: 'granulated sugar', qty_min: 1.25, qty_max: 1.25, unit: 'cup', prep: '250g; divided' });
  assert.strictEqual(p('1 Tablespoon (8g) cornstarch').unit, 'tbsp');
  assert.strictEqual(p('1/8 teaspoon ground cloves').qty_min, 0.125);
  const r = p('4 to 6 Tbsp unsalted butter softened*');
  assert.deepStrictEqual([r.qty_min, r.qty_max, r.unit], [4, 6, 'tbsp']);
  const none = p('Salt and pepper to taste');
  assert.strictEqual(none.qty_min, null);
  assert.strictEqual(none.name, 'Salt and pepper to taste');
  assert.strictEqual(p('½ cup milk').qty_min, 0.5);
  assert.strictEqual(p('two eggs').qty_min, 2);
});
