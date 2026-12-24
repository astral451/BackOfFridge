// "Cooked it": takes what a recipe used out of inventory, and undoes it.
// Design notes in docs/recipes-design.md. In short:
//  - The client says which item each ingredient came from and how much
//    (in the recipe's own unit). Here that becomes a change to the item.
//  - Sized items ("12 oz" bags) lose a fraction of a package; fill-level
//    items lower the open one's percentage and roll to the next unit;
//    counted things (eggs, lemons) lose whole units.
//  - A use under 3% of a package is "tiny": reported, not taken, unless the
//    client says to include it. Nothing is lost silently and no 0.017 of a
//    bag is left behind unless asked for.
//  - Units that can't be bridged (cups of a counted item with no
//    conversion) come back as cant_compare and change nothing.
//  - Each cook is one recipe_cooked row, so it can be undone together; an
//    item changed since (used elsewhere) is left alone.

const db = require('./db');
const units = require('./units');
const store = require('./store');
const recipes = require('./recipes');

const TINY_PACKAGES = 0.03;
const round = (n, d = 3) => Math.round(n * 10 ** d) / 10 ** d;

// One use of one item. `state` is the item as it stands (earlier uses in
// the same cook already applied). Returns { result, next } where next is
// the item's new { status, quantity, fill_percent } or null for no change.
function planUse(g, state, amount, include) {
  const it = state;
  const res = { ingredient_id: g.id, ingredient: g.name, item_id: it.id, item: it.name, item_unit: it.unit, amount, unit: g.unit };
  if (!(amount > 0)) return { result: { ...res, status: 'no_amount' }, next: null };
  const key = recipes.productKey(it.barcode, it.name);
  const map = (g.sources || []).find((s) => s.from_qty && s.item_key === key);
  const d = units.equivalencyDensity(it) || g.density || units.densityFor(it.name) || units.densityFor(g.name);
  const size = units.parseSize(it.unit);
  const stock = units.stockAmount(it);
  const q = Number(it.quantity) || 0;
  const cant = () => ({ result: { ...res, status: 'cant_compare' }, next: null });

  // Work out what leaves: `measure` in the item's own measure, or `count` units.
  let measure = null;
  let count = null;
  if (map) {
    const gUnit = units.normalizeUnit(g.unit);
    let inFrom = amount;
    if (units.normalizeUnit(map.from_unit) !== gUnit) inFrom = units.convertWithDensity(amount, g.unit, map.from_unit, d);
    if (inFrom == null) return cant();
    const inTo = (inFrom * map.to_qty) / map.from_qty;
    if (units.UNITS[map.to_unit]) {
      if (!stock) return cant();
      measure = units.convertWithDensity(inTo, map.to_unit, stock.unit, d);
      if (measure == null) return cant();
    } else count = Math.ceil(inTo - 1e-9);
  } else if (stock) {
    measure = units.convertWithDensity(amount, g.unit, stock.unit, d);
    if (measure == null) return cant();
  } else {
    const gUnit = units.normalizeUnit(g.unit);
    const itemUnit = units.normalizeUnit(it.unit);
    if (units.dimension(gUnit) === 'count' && (gUnit === itemUnit || (!gUnit && !it.unit))) count = Math.ceil(amount - 1e-9);
    else return cant();
  }

  // Sized package: measure -> fraction of a package.
  let removedQty; // in the item's quantity terms (packages, or the amount for a bare unit, or units)
  let packages = null;
  if (measure != null && size) {
    packages = measure / stock.per_package;
    removedQty = packages;
  } else if (measure != null) removedQty = measure; // unit "oz", quantity is the amount
  else removedQty = count;

  if (packages != null && packages < TINY_PACKAGES && !include) {
    return { result: { ...res, status: 'tiny', packages: round(packages, 4), measure: round(measure, 3), measure_unit: stock.unit }, next: null };
  }

  const isFill = it.tracking_mode === 'fill_level' && size;
  const fillNow = isFill && it.fill_percent != null && q >= 1 ? it.fill_percent : 100;
  const have = isFill ? (q - 1) + fillNow / 100 : q;
  const left = have - removedQty;
  const short = left < -1e-9;
  const detail = {
    packages: packages == null ? null : round(packages, 4),
    measure: measure == null ? null : round(measure, 3), measure_unit: stock ? stock.unit : null,
    removed: round(Math.min(removedQty, have), 4),
  };
  if (left <= (size ? 0.005 : 1e-9)) {
    return { result: { ...res, ...detail, status: 'ok', used_up: true, short }, next: { status: 'consumed', quantity: 0, fill_percent: it.fill_percent } };
  }
  let next;
  if (isFill) {
    const q2 = Math.ceil(left - 1e-9);
    next = { status: 'active', quantity: q2, fill_percent: Math.max(1, Math.min(100, Math.round((left - (q2 - 1)) * 100))) };
  } else {
    next = { status: 'active', quantity: round(left, size ? 3 : 4), fill_percent: it.fill_percent };
  }
  return { result: { ...res, ...detail, status: 'ok', used_up: false, short: false, after_quantity: next.quantity }, next };
}

// `uses`: [{ ingredient_id, item_id, amount, include? }]. With apply false
// nothing is written: it is the preview the review screen shows.
function run(householdId, recipe, uses, { apply = false, username = null, scale = 1 } = {}) {
  const byId = new Map(recipe.ingredients.map((g) => [g.id, g]));
  const states = new Map();
  const originals = new Map();
  const results = [];
  for (const u of uses) {
    const g = byId.get(Number(u.ingredient_id));
    if (!g) { results.push({ ingredient_id: u.ingredient_id, item_id: u.item_id, status: 'not_found' }); continue; }
    let st = states.get(Number(u.item_id));
    if (!st) {
      const row = store.getItem(householdId, Number(u.item_id));
      if (!row || row.status !== 'active') { results.push({ ingredient_id: g.id, ingredient: g.name, item_id: u.item_id, status: 'not_found' }); continue; }
      st = { ...row };
      states.set(row.id, st);
      originals.set(row.id, { status: row.status, quantity: row.quantity, fill_percent: row.fill_percent });
    }
    const { result, next } = planUse(g, st, Number(u.amount), !!u.include);
    results.push(result);
    if (next) Object.assign(st, next);
  }
  if (!apply) return { results, cooked_id: null };

  const changes = [];
  let cookedId = null;
  const tx = db.transaction(() => {
    for (const [id, st] of states) {
      const before = originals.get(id);
      const after = { status: st.status, quantity: st.quantity, fill_percent: st.fill_percent };
      if (before.status === after.status && before.quantity === after.quantity && before.fill_percent === after.fill_percent) continue;
      changes.push({ item_id: id, before, after });
    }
    const ins = db.prepare('INSERT INTO recipe_cooked (household_id, recipe_id, title, scale, changes, created_by) VALUES (?, ?, ?, ?, ?, ?)')
      .run(householdId, recipe.id, recipe.title, scale, JSON.stringify(changes), username);
    cookedId = Number(ins.lastInsertRowid);
    for (const c of changes) {
      const row = store.getItem(householdId, c.item_id);
      store.updateItemQuantity(householdId, c.item_id, {
        quantity: c.after.quantity, status: c.after.status, fillPercent: c.after.fill_percent,
        prevStatus: c.before.status, prevQuantity: c.before.quantity,
        prevFillPercent: row.tracking_mode === 'fill_level' ? c.before.fill_percent : null,
        thrownOutDate: row.thrown_out_date,
      });
    }
    for (const r of results) {
      if (r.status !== 'ok' || !r.removed) continue;
      store.recordEvent(householdId, r.item_id, r.item, 'consumed',
        { quantity: r.removed, unit: r.item_unit, recipe_id: recipe.id, recipe: recipe.title, cooked_id: cookedId }, username);
    }
  });
  tx();
  return { results, cooked_id: cookedId };
}

// Puts back what one cook took, except items changed since.
function undo(householdId, cookedId, username) {
  const row = db.prepare('SELECT * FROM recipe_cooked WHERE id = ? AND household_id = ?').get(cookedId, householdId);
  if (!row) return null;
  if (row.undone_at) return { restored: [], skipped: [], already: true };
  const restored = [];
  const skipped = [];
  const tx = db.transaction(() => {
    for (const c of JSON.parse(row.changes)) {
      const it = store.getItem(householdId, c.item_id);
      if (!it) { skipped.push({ item_id: c.item_id, name: null }); continue; }
      const same = it.status === c.after.status && it.quantity === c.after.quantity && it.fill_percent === c.after.fill_percent;
      if (!same) { skipped.push({ item_id: it.id, name: it.name }); continue; }
      store.updateItemQuantity(householdId, it.id, {
        quantity: c.before.quantity, status: c.before.status, fillPercent: c.before.fill_percent,
        prevStatus: null, prevQuantity: null, prevFillPercent: null, thrownOutDate: it.thrown_out_date,
      });
      store.recordEvent(householdId, it.id, it.name, 'undo', { restored_status: c.before.status, restored_quantity: c.before.quantity, cooked_id: row.id }, username);
      restored.push({ item_id: it.id, name: it.name });
    }
    db.prepare("UPDATE recipe_cooked SET undone_at = datetime('now') WHERE id = ?").run(row.id);
  });
  tx();
  return { restored, skipped };
}

module.exports = { run, undo, planUse, TINY_PACKAGES };
