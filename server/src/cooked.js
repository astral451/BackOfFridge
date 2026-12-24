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
  const res = { ingredient_id: g.id, ingredient: g.name, item_id: it.id, item: it.name, item_unit: it.unit, amount, unit: g.unit,
    sized: !!units.parseSize(it.unit), tracking: it.tracking_mode };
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
    const gone = { status: 'consumed', quantity: 0, fill_percent: it.fill_percent };
    return { result: { ...res, ...detail, status: 'ok', used_up: true, short, after: { ...gone, tracking_mode: it.tracking_mode } }, next: gone };
  }
  let next;
  if (isFill) {
    const q2 = Math.ceil(left - 1e-9);
    next = { status: 'active', quantity: q2, fill_percent: Math.max(1, Math.min(100, Math.round((left - (q2 - 1)) * 100))) };
  } else {
    next = { status: 'active', quantity: round(left, size ? 3 : 4), fill_percent: it.fill_percent };
  }
  return { result: { ...res, ...detail, status: 'ok', used_up: false, short: false, after: { ...next, tracking_mode: it.tracking_mode } }, next };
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
      originals.set(row.id, { status: row.status, quantity: row.quantity, fill_percent: row.fill_percent, tracking_mode: row.tracking_mode });
    }
    // "Track this by percentage from now on": a measured item that was only counted
    // becomes a fill-level one first, so the amount comes off its open one.
    let converted = false;
    if (u.track_percent && st.tracking_mode !== 'fill_level' && units.parseSize(st.unit) && Number(st.quantity) > 0) {
      const P = Number(st.quantity);
      const q2 = Math.max(1, Math.ceil(P - 1e-9));
      st.tracking_mode = 'fill_level';
      st.quantity = q2;
      st.fill_percent = Math.max(1, Math.min(100, Math.round((P - (q2 - 1)) * 100)));
      converted = true;
    }
    const { result, next } = planUse(g, st, Number(u.amount), !!u.include);
    if (converted) result.converted = true;
    results.push(result);
    if (next) Object.assign(st, next);
  }
  if (!apply) return { results, cooked_id: null };

  const changes = [];
  let cookedId = null;
  const tx = db.transaction(() => {
    for (const [id, st] of states) {
      const before = originals.get(id);
      const after = { status: st.status, quantity: st.quantity, fill_percent: st.fill_percent, tracking_mode: st.tracking_mode };
      if (before.status === after.status && before.quantity === after.quantity && before.fill_percent === after.fill_percent && before.tracking_mode === after.tracking_mode) continue;
      changes.push({ item_id: id, before, after });
    }
    const ins = db.prepare('INSERT INTO recipe_cooked (household_id, recipe_id, title, scale, changes, created_by) VALUES (?, ?, ?, ?, ?, ?)')
      .run(householdId, recipe.id, recipe.title, scale, JSON.stringify(changes), username);
    cookedId = Number(ins.lastInsertRowid);
    for (const c of changes) {
      const row = store.getItem(householdId, c.item_id);
      if (c.after.tracking_mode !== c.before.tracking_mode) {
        db.prepare('UPDATE items SET tracking_mode = ? WHERE id = ? AND household_id = ?').run(c.after.tracking_mode, c.item_id, householdId);
        row.tracking_mode = c.after.tracking_mode;
      }
      store.updateItemQuantity(householdId, c.item_id, {
        quantity: c.after.quantity, status: c.after.status, fillPercent: c.after.fill_percent,
        prevStatus: c.before.status, prevQuantity: c.before.quantity,
        prevFillPercent: c.before.tracking_mode === 'fill_level' ? c.before.fill_percent : null,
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
      const same = it.status === c.after.status && it.quantity === c.after.quantity && it.fill_percent === c.after.fill_percent
        && (c.after.tracking_mode === undefined || it.tracking_mode === c.after.tracking_mode);
      if (!same) { skipped.push({ item_id: it.id, name: it.name }); continue; }
      if (c.before.tracking_mode && c.before.tracking_mode !== it.tracking_mode) {
        db.prepare('UPDATE items SET tracking_mode = ? WHERE id = ? AND household_id = ?').run(c.before.tracking_mode, it.id, householdId);
      }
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

// "It wasn't quite that": sets what is really left of an item this cook
// changed, and keeps it part of the same cook (so undo still works). Refused
// when the item has been touched since. body: { quantity, fill_percent? }.
function adjust(householdId, cookedId, itemId, body, username) {
  const row = db.prepare('SELECT * FROM recipe_cooked WHERE id = ? AND household_id = ?').get(cookedId, householdId);
  if (!row) return { status: 404, error: 'Not found' };
  if (row.undone_at) return { status: 409, error: 'That cook was undone.' };
  const changes = JSON.parse(row.changes);
  const c = changes.find((x) => x.item_id === Number(itemId));
  const it = c && store.getItem(householdId, c.item_id);
  if (!c || !it) return { status: 404, error: 'That item wasn\u2019t part of this cook.' };
  const same = it.status === c.after.status && it.quantity === c.after.quantity && it.fill_percent === c.after.fill_percent;
  if (!same) return { status: 409, error: 'That item has changed since. Edit it from your items instead.' };
  const quantity = Number(body.quantity);
  if (!(quantity >= 0) || !Number.isFinite(quantity)) return { status: 400, error: 'Check how much is left.' };
  const isFill = it.tracking_mode === 'fill_level';
  let fill = it.fill_percent;
  if (isFill && body.fill_percent !== undefined && body.fill_percent !== null && body.fill_percent !== '') {
    fill = Number(body.fill_percent);
    if (!(fill >= 0 && fill <= 100)) return { status: 400, error: 'Percent must be between 0 and 100.' };
  }
  const gone = quantity <= 0;
  const after = { ...c.after, status: gone ? 'consumed' : 'active', quantity: gone ? 0 : quantity, fill_percent: isFill ? (gone ? it.fill_percent : fill) : it.fill_percent };
  const tx = db.transaction(() => {
    store.updateItemQuantity(householdId, it.id, {
      quantity: after.quantity, status: after.status, fillPercent: after.fill_percent,
      prevStatus: c.before.status, prevQuantity: c.before.quantity, prevFillPercent: c.before.tracking_mode === 'fill_level' ? c.before.fill_percent : null,
      thrownOutDate: it.thrown_out_date,
    });
    c.after = after;
    db.prepare('UPDATE recipe_cooked SET changes = ? WHERE id = ?').run(JSON.stringify(changes), row.id);
    store.recordEvent(householdId, it.id, it.name, 'fill_level_set', { from: it.fill_percent, to: after.fill_percent, quantity_from: it.quantity, quantity_to: after.quantity, cooked_id: row.id, adjusted: true }, username);
  });
  tx();
  return { status: 200, after };
}

module.exports = { run, undo, adjust, planUse, TINY_PACKAGES };
