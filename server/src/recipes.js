// Recipes for a household (migration 007; design in docs/recipes-design.md):
// storage, scaling, and the inventory check. Every function takes the
// household id and only touches that household's rows.

const db = require('./db');
const units = require('./units');
const namematch = require('./namematch');

function requireHousehold(householdId) {
  if (!Number.isInteger(householdId)) throw new Error('household id required');
  return householdId;
}

const json = (v) => (v == null ? null : JSON.stringify(v));
const unjson = (s, fallback) => {
  if (s == null || s === '') return fallback;
  try { return JSON.parse(s); } catch (e) { return fallback; }
};

function productKey(barcode, name) {
  return barcode ? barcode : 'name:' + String(name || '').trim().toLowerCase();
}

// --- Validation ------------------------------------------------------------

const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));

// Cleans a recipe body from the client. Returns { error } or { value }.
function clean(body) {
  const title = String(body.title || '').trim();
  if (!title) return { error: 'A recipe needs a title.' };
  const servings = num(body.servings);
  if (servings != null && !(servings > 0)) return { error: 'Servings must be more than 0.' };
  const list = (v) => (Array.isArray(v) ? v.map((s) => String(s).trim()).filter(Boolean) : []);
  const ingredients = [];
  for (const raw of Array.isArray(body.ingredients) ? body.ingredients : []) {
    const name = String(raw.name || '').trim();
    if (!name) continue; // blank rows in the form are dropped
    let min = num(raw.qty_min != null ? raw.qty_min : raw.qty);
    let max = num(raw.qty_max != null ? raw.qty_max : raw.qty);
    if (min == null && max != null) min = max;
    if (max == null && min != null) max = min;
    if ((min != null && !(min >= 0)) || (max != null && !(max >= 0)) || (min != null && max < min)) {
      return { error: `Check the amount for "${name}".` };
    }
    ingredients.push({
      raw: raw.raw ? String(raw.raw).trim() : null,
      name,
      qty_min: min,
      qty_max: max,
      unit: units.normalizeUnit(raw.unit),
      prep: raw.prep ? String(raw.prep).trim() : null,
      note_ref: raw.note_ref ? String(raw.note_ref).trim() : null,
      alternatives: list(raw.alternatives),
      scales_with: raw.scales_with ? String(raw.scales_with).trim() : null,
      always_have: raw.always_have ? 1 : 0,
      item_key: raw.item_key ? String(raw.item_key).trim() : null,
      density: num(raw.density) > 0 ? num(raw.density) : null,
    });
  }
  return {
    value: {
      title,
      servings,
      servings_basis: body.servings_basis ? String(body.servings_basis).trim() : null,
      equipment: list(body.equipment),
      steps: list(body.steps),
      notes: body.notes && typeof body.notes === 'object' ? body.notes : {},
      timing: body.timing && typeof body.timing === 'object' ? body.timing : null,
      nutrition: body.nutrition && typeof body.nutrition === 'object' ? body.nutrition : null,
      source: body.source ? String(body.source).trim() : null,
      ingredients,
    },
  };
}

// --- Storage -----------------------------------------------------------------

function writeIngredients(householdId, recipeId, ingredients) {
  const ins = db.prepare(`
    INSERT INTO recipe_ingredients (recipe_id, household_id, position, raw, name, qty_min, qty_max, unit,
      prep, note_ref, alternatives, scales_with, always_have, item_key, density)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  ingredients.forEach((g, i) => {
    ins.run(recipeId, householdId, i, g.raw, g.name, g.qty_min, g.qty_max, g.unit, g.prep, g.note_ref,
      json(g.alternatives), g.scales_with, g.always_have, g.item_key, g.density);
  });
}

const createRecipe = db.transaction((householdId, value, username) => {
  requireHousehold(householdId);
  const r = db.prepare(`
    INSERT INTO recipes (household_id, title, servings, servings_basis, equipment, steps, notes, timing, nutrition, source, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(householdId, value.title, value.servings, value.servings_basis, json(value.equipment), json(value.steps),
    json(value.notes), json(value.timing), json(value.nutrition), value.source, username || null);
  writeIngredients(householdId, r.lastInsertRowid, value.ingredients);
  return getRecipe(householdId, r.lastInsertRowid);
});

const replaceRecipe = db.transaction((householdId, id, value) => {
  requireHousehold(householdId);
  const r = db.prepare(`
    UPDATE recipes SET title = ?, servings = ?, servings_basis = ?, equipment = ?, steps = ?, notes = ?,
      timing = ?, nutrition = ?, source = ?, updated_at = datetime('now')
    WHERE id = ? AND household_id = ?
  `).run(value.title, value.servings, value.servings_basis, json(value.equipment), json(value.steps),
    json(value.notes), json(value.timing), json(value.nutrition), value.source, id, householdId);
  if (!r.changes) return null;
  // Keep a confirmed link or density when the same ingredient is still there.
  const old = db.prepare('SELECT name, item_key, density FROM recipe_ingredients WHERE recipe_id = ?').all(id);
  db.prepare('DELETE FROM recipe_ingredients WHERE recipe_id = ?').run(id);
  for (const g of value.ingredients) {
    const was = old.find((o) => o.name.toLowerCase() === g.name.toLowerCase());
    if (was) {
      if (!g.item_key) g.item_key = was.item_key;
      if (!g.density) g.density = was.density;
    }
  }
  writeIngredients(householdId, id, value.ingredients);
  return getRecipe(householdId, id);
});

function deleteRecipe(householdId, id) {
  requireHousehold(householdId);
  const tx = db.transaction(() => {
    const r = db.prepare('DELETE FROM recipes WHERE id = ? AND household_id = ?').run(id, householdId);
    if (r.changes) db.prepare('DELETE FROM recipe_ingredients WHERE recipe_id = ?').run(id);
    return r.changes > 0;
  });
  return tx();
}

function listRecipes(householdId) {
  return db.prepare(`
    SELECT r.id, r.title, r.servings, r.source, r.updated_at,
      (SELECT COUNT(*) FROM recipe_ingredients g WHERE g.recipe_id = r.id) AS ingredient_count
    FROM recipes r WHERE r.household_id = ? ORDER BY LOWER(r.title)
  `).all(requireHousehold(householdId));
}

function getRecipe(householdId, id) {
  const r = db.prepare('SELECT * FROM recipes WHERE id = ? AND household_id = ?').get(id, requireHousehold(householdId));
  if (!r) return null;
  const ingredients = db.prepare('SELECT * FROM recipe_ingredients WHERE recipe_id = ? ORDER BY position').all(id)
    .map((g) => ({ ...g, always_have: !!g.always_have, alternatives: unjson(g.alternatives, []) }));
  return {
    id: r.id, title: r.title, servings: r.servings, servings_basis: r.servings_basis,
    equipment: unjson(r.equipment, []), steps: unjson(r.steps, []), notes: unjson(r.notes, {}),
    timing: unjson(r.timing, null), nutrition: unjson(r.nutrition, null),
    source: r.source, created_by: r.created_by, created_at: r.created_at, updated_at: r.updated_at,
    ingredients,
  };
}

function linkIngredient(householdId, recipeId, ingredientId, itemKey) {
  const r = db.prepare(`
    UPDATE recipe_ingredients SET item_key = ? WHERE id = ? AND recipe_id = ? AND household_id = ?
  `).run(itemKey || null, ingredientId, recipeId, requireHousehold(householdId));
  return r.changes > 0;
}

// --- Scaling -------------------------------------------------------------------

// factor from ?scale=2 or ?servings=4. Returns { factor } or { error }.
function scaleFactor(recipe, { scale, servings }) {
  if (servings != null && servings !== '') {
    const n = Number(servings);
    if (!(n > 0)) return { error: 'Servings must be more than 0.' };
    if (!recipe.servings) return { error: 'This recipe has no servings to scale from.' };
    return { factor: n / recipe.servings };
  }
  if (scale != null && scale !== '') {
    const f = Number(scale);
    if (!(f > 0) || f > 100) return { error: 'Scale must be more than 0.' };
    return { factor: f };
  }
  return { factor: 1 };
}

function rangeText(min, max, unit, tidy = true) {
  if (min == null) return '';
  const t = tidy ? units.tidy(min, unit) : { qty: min, unit: units.normalizeUnit(unit) };
  // Scale max the same step, so "4 to 6 tbsp" stays one unit.
  const hi = max != null && max !== min ? units.convert(max, unit, t.unit) : null;
  const hiQty = hi != null ? hi : max != null && max !== min ? max * (t.qty / min) : null;
  const q = hiQty != null ? `${units.formatQty(t.qty)} to ${units.formatQty(hiQty)}` : units.formatQty(t.qty);
  return t.unit ? `${q} ${t.unit}` : q;
}

// The recipe with every amount multiplied by `factor`, each ingredient with
// a ready `display` ("2 tbsp") and `scaled` { qty_min, qty_max, unit }.
// Ingredients with a scaling rule that isn't linear carry `check_notes`.
function scaled(recipe, factor) {
  return {
    ...recipe,
    factor,
    servings: recipe.servings ? recipe.servings * factor : null,
    ingredients: recipe.ingredients.map((g) => {
      const min = g.qty_min == null ? null : g.qty_min * factor;
      const max = g.qty_max == null ? null : g.qty_max * factor;
      return {
        ...g,
        scaled: { qty_min: min, qty_max: max, unit: g.unit },
        display: min == null ? 'to taste' : rangeText(min, max, g.unit, factor !== 1), // as written at 1x
        check_notes: factor !== 1 && !!g.scales_with,
      };
    }),
  };
}

// --- Inventory check -------------------------------------------------------------

const EXPIRING_DAYS = 3;

// Whole days from today until an expiration date (negative: expired
// that many days ago). null with no date.
function daysUntil(dateStr, now = new Date()) {
  if (!dateStr) return null;
  const [y, m, d] = String(dateStr).slice(0, 10).split('-').map(Number);
  if (!y) return null;
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((Date.UTC(y, m - 1, d) - today) / 86400000);
}

const singular = (w) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);
const normName = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(Boolean).map(singular).join(' ');

function activeItems(householdId) {
  return db.prepare(`
    SELECT id, name, barcode, unit, quantity, purchased_quantity, tracking_mode, fill_percent, expiration_date, location, equiv_qty, equiv_unit
    FROM items WHERE household_id = ? AND status = 'active'
  `).all(requireHousehold(householdId));
}

// All active items that are this ingredient name, best first:
// the confirmed link, then exact (plural-trimmed) names. `suggested` are
// close-but-not-exact names, for the user to confirm; never counted as had.
function matchItems(g, items) {
  const confirmed = g.item_key ? items.filter((i) => productKey(i.barcode, i.name) === g.item_key) : [];
  if (confirmed.length) return { items: confirmed, suggested: [] };
  const want = normName(g.name);
  const exact = items.filter((i) => normName(i.name) === want);
  if (exact.length) return { items: exact, suggested: [] };
  const suggested = namematch.bestMatches(g.name, null, items.map((i) => ({ name: i.name, id: i.id })))
    .map((c) => ({ id: c.id, name: c.name, score: c.score }));
  return { items: [], suggested };
}

// Checks one ingredient (scaled `need`: { qty, unit, name }) against items.
// status: have | short | missing | cant_compare | always | to_taste
function checkIngredient(g, factor, items, now) {
  const base = { id: g.id, name: g.name, unit: g.unit };
  if (g.always_have) return { ...base, status: 'always' };
  const min = g.qty_min == null ? null : g.qty_min * factor;
  const max = g.qty_max == null ? null : g.qty_max * factor;
  const need = max == null ? null : max; // plan for the top of a range
  const tries = [{ name: g.name, alt: false }].concat((g.alternatives || []).map((a) => ({ name: a, alt: true })));
  let best = null;
  const suggested = [];
  for (const t of tries) {
    const m = matchItems(t.alt ? { name: t.name } : g, items);
    if (!t.alt) suggested.push(...m.suggested);
    if (!m.items.length) continue;
    const per = m.items.map((it) => {
      const stock = units.stockAmount(it);
      const use = need == null ? null : units.usage({ qty: need, unit: g.unit, name: g.name }, it, g.density);
      const days = daysUntil(it.expiration_date, now);
      return { item: it, stock, use, days };
    });
    best = { via: t, per };
    break;
  }
  if (!best) {
    return { ...base, need_qty: need, status: 'missing', suggested: dedupe(suggested), short_by: need };
  }
  const first = best.per[0];
  const it = first.item;
  const expiry = best.per.map((p) => p.days).filter((d) => d != null).sort((a, b) => a - b)[0];
  const out = {
    ...base, need_qty: need, need_min: min, matched: { id: it.id, name: it.name, unit: it.unit, quantity: it.quantity, location: it.location },
    via_alternative: best.via.alt ? best.via.name : null,
    expires_in_days: expiry == null ? null : expiry,
    expiry: expiry == null ? null : expiry < 0 ? 'expired' : expiry <= EXPIRING_DAYS ? 'soon' : 'ok',
  };
  if (need == null) return { ...out, status: 'to_taste' };
  // Sum the measurable stock across all matching items, in the first one's measure.
  if (first.use) {
    const total = best.per.reduce((s, p) => s + (p.stock ? (units.convert(p.stock.amount, p.stock.unit, first.use.unit) ?? 0) : 0), 0);
    out.usage = { ...first.use, have: total, percent_of_stock: total ? (first.use.used / total) * 100 : null };
    out.status = first.use.used <= total + 1e-9 ? 'have' : 'short';
    if (out.status === 'short') {
      out.short_by = need * (1 - total / first.use.used); // in the recipe's unit, for the shopping list
      out.short_by_display = first.use.used - total; // in the item's measure, for the page
    }
    return out;
  }
  // Counts ("3 cloves", "2 eggs"): compare when the item is counted in the same word, else just "have some".
  const itemUnit = units.normalizeUnit(it.unit);
  const gUnit = units.normalizeUnit(g.unit);
  const sameCount = gUnit === itemUnit || (!gUnit && !units.parseSize(it.unit));
  if (sameCount) {
    const total = best.per.reduce((s, p) => s + (Number(p.item.quantity) || 0), 0);
    out.status = total >= need ? 'have' : 'short';
    out.usage = { used: need, have: total, unit: g.unit };
    if (out.status === 'short') out.short_by = need - total;
    return out;
  }
  out.status = 'cant_compare';
  return out;
}

function dedupe(list) {
  const seen = new Set();
  return list.filter((s) => (seen.has(s.id) ? false : (seen.add(s.id), true))).slice(0, 3);
}

function check(householdId, recipe, factor = 1, now = new Date()) {
  const items = activeItems(householdId);
  const rows = recipe.ingredients.map((g) => checkIngredient(g, factor, items, now));
  const count = (s) => rows.filter((r) => r.status === s).length;
  return {
    factor,
    rows,
    summary: {
      have: count('have') + count('always') + count('to_taste'),
      short: count('short'),
      missing: count('missing'),
      cant_compare: count('cant_compare'),
      expired: rows.filter((r) => r.expiry === 'expired').length,
      expiring: rows.filter((r) => r.expiry === 'soon').length,
    },
  };
}

module.exports = {
  clean, createRecipe, replaceRecipe, deleteRecipe, listRecipes, getRecipe, linkIngredient,
  scaleFactor, scaled, check, daysUntil, productKey, activeItems,
};
