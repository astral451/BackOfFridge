// "Cooked it": turns a recipe's ticked sources into deductions from inventory.
//
// plan()   - for each ingredient, which items give how much, worked out the
//            same way the check page does (a source is used up before the
//            next one is touched), then expressed in the item's own terms:
//            packages for a sized item, units for a counted one, a lower
//            fill level for a fill-level item.
// apply()  - takes the (possibly edited) deductions off, one `consumed`
//            event per item plus one `cooked` event that remembers the
//            before-state of every item so the whole thing can be undone.
// undo()   - puts those items back, unless one has changed since.
//
// Amounts are in the item's `quantity` units (what /consume takes).
// A deduction is a fraction of what the item holds: 0.1 of a 12 oz bag,
// 1/3 of a lemon rounds up to 1 lemon.

const db = require('./db');
const store = require('./store');
const recipes = require('./recipes');
const units = require('./units');

function requireHousehold(householdId) {
  if (!Number.isInteger(householdId)) throw new Error('household id required');
  return householdId;
}

const TINY_SHARE = 0.05; // under 5% of one package: shown flagged in the review
const EPS = 1e-9;
const round3 = (n) => Math.round(n * 1000) / 1000;

// Fills `need` from the ticked supply rows in order (soonest to expire
// first). Returns { used: { item id: amount in the recipe's unit }, left }.
// Same arithmetic as allocate() in public/recipe.js.
function allocate(need, supply, ticked) {
  let left = need == null ? 0 : need;
  const used = {};
  for (const s of supply) {
    if (!ticked[s.item_id] || s.have == null || left <= EPS) continue;
    const take = Math.min(s.have, left);
    used[s.item_id] = take;
    left -= take;
  }
  return { used, left: left > EPS ? left : 0 };
}

// What one item holds, in packages (the units `quantity` counts, with the
// open one's fill level folded in for fill-level items).
function packagesHeld(item) {
  const q = Number(item.quantity) || 0;
  if (item.tracking_mode === 'fill_level' && item.fill_percent != null && q >= 1) return (q - 1) + item.fill_percent / 100;
  return q;
}

// Where an item ends up after taking `deduct` packages off it.
// { quantity, fill_percent, status } - used up when nothing is left.
function after(item, deduct) {
  const held = packagesHeld(item);
  const left = held - deduct;
  if (left <= EPS) return { quantity: 0, fill_percent: item.fill_percent, status: 'consumed' };
  if (item.tracking_mode === 'fill_level' && item.fill_percent != null) {
    const q = Math.ceil(left - EPS);
    const open = Math.round((left - (q - 1)) * 100);
    return { quantity: q, fill_percent: open > 100 ? 100 : open, status: 'active' };
  }
  return { quantity: round3(left), fill_percent: item.fill_percent, status: 'active' };
}

// A counted thing (3 lemons, 2 onions) has no size: whole units only.
function isCounted(item) {
  return item.tracking_mode !== 'fill_level' && !units.parseSize(item.unit) && !units.UNITS[units.normalizeUnit(item.unit)];
}

function itemRow(householdId, id) {
  return db.prepare('SELECT * FROM items WHERE id = ? AND household_id = ?').get(id, requireHousehold(householdId));
}

// The review: one line per (ingredient, item) pair.
//   using: { ingredient id: [item id, ...] } the "Use this" ticks; an
//   ingredient with no entry gets the sources that expire soonest.
// Each line: { ingredient_id, ingredient, item_id, item_name, unit,
//   tracking_mode, fraction, exact, round_up, deduct, tiny, counted,
//   per_package, measure_unit, after }
//   exact    - the real share, in packages (0.1 of a bag)
//   round_up - the whole-package alternative
//   deduct   - what the page starts with (exact, or whole for counted things)
function plan(householdId, recipe, factor, using = {}) {
  const checked = recipes.check(householdId, recipe, factor, new Date(), true);
  const lines = [];
  const unplanned = []; // ingredients that can't be turned into a deduction
  for (const row of checked.rows) {
    if (row.status === 'always' || row.status === 'to_taste' || row.need_qty == null) continue;
    if (!row.supply) {
      unplanned.push({ ingredient_id: row.id, ingredient: row.name, reason: row.status === 'missing' ? 'not in inventory' : 'amount can’t be worked out' });
      continue;
    }
    let ticked = {};
    if (Array.isArray(using[row.id])) for (const id of using[row.id]) ticked[id] = true;
    else {
      let left = row.need_qty;
      for (const s of row.supply) {
        if (s.have == null || left <= EPS) continue;
        ticked[s.item_id] = true;
        left -= s.have;
      }
    }
    const alloc = allocate(row.need_qty, row.supply, ticked);
    if (!Object.keys(alloc.used).length) {
      unplanned.push({ ingredient_id: row.id, ingredient: row.name, reason: 'no source ticked' });
      continue;
    }
    for (const s of row.supply) {
      const take = alloc.used[s.item_id];
      if (!take) continue;
      const item = itemRow(householdId, s.item_id);
      if (!item) continue;
      const fraction = s.have > 0 ? Math.min(1, take / s.have) : 0;
      const held = packagesHeld(item);
      const exact = round3(fraction * held);
      const counted = isCounted(item);
      const wholeUp = Math.min(Math.ceil(exact - EPS), Math.max(1, Math.ceil(held - EPS)));
      const size = units.parseSize(item.unit);
      const per = size ? size.amount * size.count : null;
      const deduct = counted ? Math.max(1, wholeUp) : exact;
      lines.push({
        ingredient_id: row.id,
        ingredient: row.name,
        item_id: item.id,
        item_name: item.name,
        unit: item.unit,
        tracking_mode: item.tracking_mode,
        quantity: item.quantity,
        fill_percent: item.fill_percent,
        used: round3(take),
        used_unit: row.unit,
        fraction,
        exact,
        round_up: wholeUp,
        deduct: Math.min(deduct, held),
        counted,
        tiny: !counted && exact > 0 && exact < TINY_SHARE,
        per_package: per,
        measure_unit: size ? size.unit : null,
        after: after(item, Math.min(deduct, held)),
      });
    }
  }
  return { factor, lines, unplanned };
}

// Takes `lines` ([{ item_id, deduct, ingredient? }]; deduct in the item's
// quantity units, 0 skips it) off inventory. Returns { event_id, items }.
function apply(householdId, recipe, factor, lines, username) {
  requireHousehold(householdId);
  const todo = [];
  const merged = new Map(); // two ingredients can draw on one item
  for (const l of lines) {
    const d = Number(l.deduct);
    if (!(d > 0)) continue;
    merged.set(Number(l.item_id), (merged.get(Number(l.item_id)) || 0) + d);
  }
  for (const [itemId, deduct] of merged) {
    const item = itemRow(householdId, itemId);
    if (!item || item.status !== 'active') return { error: 'An item is no longer in inventory. Reload and check again.' };
    todo.push({ item, deduct: Math.min(deduct, packagesHeld(item)) });
  }
  if (!todo.length) return { error: 'Nothing to take off.' };

  const detailBase = { recipe_id: recipe.id, title: recipe.title, scale: factor };
  const items = [];
  const run = db.transaction(() => {
    for (const { item, deduct } of todo) {
      const next = after(item, deduct);
      store.updateItemQuantity(householdId, item.id, {
        quantity: next.quantity,
        status: next.status,
        fillPercent: next.fill_percent,
        prevStatus: item.status,
        prevQuantity: item.quantity,
        prevFillPercent: item.tracking_mode === 'fill_level' ? item.fill_percent : null,
        thrownOutDate: null,
      });
      const detail = { ...detailBase, quantity: round3(deduct), unit: item.unit };
      if (item.tracking_mode === 'fill_level') detail.open_fill_percent = item.fill_percent;
      store.recordEvent(householdId, item.id, item.name, 'consumed', detail, username);
      items.push({
        item_id: item.id, name: item.name,
        before: { quantity: item.quantity, fill_percent: item.fill_percent, status: item.status },
        after: next,
      });
    }
    store.recordEvent(householdId, null, recipe.title, 'cooked', { ...detailBase, items }, username);
  });
  run();
  const ev = db.prepare("SELECT id FROM item_events WHERE household_id = ? AND event_type = 'cooked' ORDER BY id DESC LIMIT 1").get(householdId);
  return { event_id: ev.id, items };
}

// Reverses a `cooked` event: each item goes back to its before-state, unless
// it has changed since (then it is left alone and reported).
function undo(householdId, eventId, username) {
  const ev = db.prepare("SELECT * FROM item_events WHERE id = ? AND household_id = ? AND event_type = 'cooked'").get(eventId, requireHousehold(householdId));
  if (!ev) return { error: 'not found', status: 404 };
  const detail = JSON.parse(ev.detail);
  if (detail.undone) return { error: 'Already undone.', status: 400 };
  const restored = [];
  const skipped = [];
  db.transaction(() => {
    for (const it of detail.items) {
      const cur = itemRow(householdId, it.item_id);
      const same = cur && round3(cur.quantity) === round3(it.after.quantity)
        && cur.status === it.after.status
        && (cur.fill_percent == null ? null : cur.fill_percent) === (it.after.fill_percent == null ? null : it.after.fill_percent);
      if (!same) { skipped.push(it.name); continue; }
      store.updateItemQuantity(householdId, cur.id, {
        quantity: it.before.quantity, status: it.before.status, fillPercent: it.before.fill_percent,
        prevStatus: null, prevQuantity: null, prevFillPercent: null, thrownOutDate: null,
      });
      store.recordEvent(householdId, cur.id, cur.name, 'undo', {
        restored_status: it.before.status, restored_quantity: it.before.quantity, recipe_id: detail.recipe_id, title: detail.title,
      }, username);
      restored.push(it.name);
    }
    db.prepare('UPDATE item_events SET detail = ? WHERE id = ?').run(JSON.stringify({ ...detail, undone: true }), ev.id);
  })();
  return { restored, skipped };
}

module.exports = { plan, apply, undo, allocate, after, packagesHeld, TINY_SHARE };
