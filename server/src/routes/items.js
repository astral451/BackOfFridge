const express = require('express');
const store = require('../store');
const trips = require('../trips');
const { requirePermission } = require('../permissions');
const { log } = require('../logger');
const { interpret } = require('../barcode');

const units = require('../units');

const router = express.Router();

const VALID_STATUS = ['active', 'consumed', 'thrown_out'];
const VALID_CATEGORY = ['perishable', 'nonperishable'];
const VALID_TRACKING_MODE = ['count', 'fill_level'];
const DEFAULT_LOW_STOCK_FILL_THRESHOLD = 25;

// Adds a computed `low_stock` flag: for fill_level items, the open unit's
// fill_percent at or below the threshold (default 25%) *and* no full units
// left behind it - two jugs of milk with the open one at 20% isn't running
// low; for count items, quantity at or below the threshold, only when
// one's been explicitly set (there's no sensible universal default across
// totally different units).
function serialize(row) {
  let lowStock = false;
  if (row.tracking_mode === 'fill_level') {
    const threshold = row.low_stock_threshold != null ? row.low_stock_threshold : DEFAULT_LOW_STOCK_FILL_THRESHOLD;
    lowStock = row.quantity <= 1 && row.fill_percent != null && row.fill_percent <= threshold;
  } else if (row.low_stock_threshold != null) {
    lowStock = row.quantity <= row.low_stock_threshold;
  }
  return { ...row, low_stock: lowStock };
}

// GET /api/items?status=active&location=fridge&tag=dairy&expiring_within_days=3
router.get('/', (req, res) => {
  const { status, location, category, tag, expiring_within_days } = req.query;
  const rows = store.listItems(req.householdId, {
    status, location, category, tag, expiringWithinDays: expiring_within_days,
  });
  res.json(rows.map(serialize));
});

router.get('/:id', (req, res) => {
  const row = store.getItem(req.householdId, req.params.id);
  if (!row) return res.status(404).json({ error: 'not found' });
  res.json(serialize(row));
});

// GET /api/items/:id/history - this item's recorded events, newest first
router.get('/:id/history', (req, res) => {
  const existing = store.getItem(req.householdId, req.params.id);
  if (!existing) return res.status(404).json({ error: 'not found' });

  const rows = store.itemHistory(req.householdId, existing.id);
  res.json(rows.map((r) => ({ ...r, detail: r.detail ? JSON.parse(r.detail) : null })));
});

// Equivalency per package ("2 cup" for a 12 oz bag): both parts or neither.
// Returns { qty, unit } (nulls when cleared) or { error }.
function readEquiv(qty, unit) {
  const blank = (v) => v === null || v === undefined || v === '';
  if (blank(qty) && blank(unit)) return { qty: null, unit: null };
  const n = Number(qty);
  const u = units.normalizeUnit(unit);
  if (!(n > 0)) return { error: 'equivalent amount must be more than 0' };
  if (!units.UNITS[u]) return { error: 'equivalent unit must be a measure like cup, tbsp, oz, g or ml' };
  return { qty: n, unit: u };
}

// POST /api/items - log a purchase
// Free-text fields get leading/trailing whitespace stripped before they're
// stored - an accidental space before or after a name (easy to do on a
// phone keyboard, or left by dictation) otherwise makes " Orange Cream
// Bubly" a different item from "Orange Cream Bubly" in searches, sorting
// and purchase counts. Done here as well as in the browser so anything
// calling the API directly is covered too.
const TEXT_FIELDS = ['name', 'location', 'tag', 'unit', 'notes'];
function trimTextFields(obj) {
  for (const f of TEXT_FIELDS) {
    if (typeof obj[f] === 'string') obj[f] = obj[f].trim();
  }
  return obj;
}

// A barcode sent with an item, normalised the same way scans are ("" or
// null clears it). Returns { value } or { error }.
function readBarcode(raw) {
  if (raw === null || raw === '') return { value: null };
  const { barcode } = interpret(String(raw));
  return barcode ? { value: barcode } : { error: 'barcode must be 8, 12, 13 or 14 digits' };
}

router.post('/', requirePermission('items:write'), (req, res) => {
  const {
    name,
    category = 'perishable',
    location = '',
    tag = '',
    quantity = 1,
    unit = '',
    purchase_date = null,
    expiration_date = null,
    notes = '',
    tracking_mode = 'count',
    fill_percent = null,
    low_stock_threshold = null,
    barcode: rawBarcode = null,
    equiv_qty = null,
    equiv_unit = null,
  } = trimTextFields({ ...req.body });

  if (!name || typeof name !== 'string') {
    return res.status(400).json({ error: 'name is required' });
  }
  if (!VALID_CATEGORY.includes(category)) {
    return res.status(400).json({ error: `category must be one of ${VALID_CATEGORY.join(', ')}` });
  }
  if (!VALID_TRACKING_MODE.includes(tracking_mode)) {
    return res.status(400).json({ error: `tracking_mode must be one of ${VALID_TRACKING_MODE.join(', ')}` });
  }
  if (fill_percent !== null && !(fill_percent >= 0 && fill_percent <= 100)) {
    return res.status(400).json({ error: 'fill_percent must be between 0 and 100' });
  }

  const parsedBarcode = readBarcode(rawBarcode);
  if (parsedBarcode.error) return res.status(400).json({ error: parsedBarcode.error });
  const equiv = readEquiv(equiv_qty, equiv_unit);
  if (equiv.error) return res.status(400).json({ error: equiv.error });

  const row = store.insertItem(req.householdId, {
    name, category, location, tag, quantity, unit, purchase_date, expiration_date, notes, tracking_mode, fill_percent, low_stock_threshold,
    barcode: parsedBarcode.value,
    equiv_qty: equiv.qty, equiv_unit: equiv.unit,
  });
  store.ensureName(req.householdId, 'locations', location);
  store.ensureName(req.householdId, 'tags', tag);
  // Buying something with a barcode teaches the app what that barcode is.
  if (row.barcode) store.rememberProduct(req.householdId, row);

  const purchaseDetail = { quantity: row.quantity, unit: row.unit, location: row.location };
  if (row.barcode) purchaseDetail.barcode = row.barcode;
  store.recordEvent(req.householdId, row.id, row.name, 'purchased', purchaseDetail, req.username);
  log(`PURCHASED "${row.name}" x${row.quantity}${row.unit ? ' ' + row.unit : ''} -> ${row.location || 'unspecified location'} by ${req.username}`);
  // The entry card sends trip: true, so the item joins the household's
  // current shopping trip (started here if there isn't one).
  const body = serialize(row);
  // trip: 'list' is "not starting a trip": tick the list, start nothing.
  if (req.body.trip === true || req.body.trip === 'list') {
    body.trip = trips.recordBought(req.householdId, row, req.username, { startTrip: req.body.trip === true });
  }
  res.status(201).json(body);
});

// POST /api/items/:id/same-as - body { name }: "Same as your 2% milk?
// Yes". The item takes a name the household already uses; see
// store.renameToExisting.
router.post('/:id/same-as', requirePermission('items:write'), (req, res) => {
  const existing = store.getItem(req.householdId, req.params.id);
  if (!existing) return res.status(404).json({ error: 'not found' });
  const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
  const known = store.allNames(req.householdId).find((n) => n.name.trim().toLowerCase() === name.toLowerCase());
  if (!name || !known) return res.status(400).json({ error: 'name must be one this household already uses' });
  const result = store.renameToExisting(req.householdId, existing, known.name, req.username);
  log(`RENAMED "${existing.name}" -> "${known.name}" (${result.renamed} item(s), ${result.linked} linked) by ${req.username}`);
  res.json({ ...result, item: serialize(store.getItem(req.householdId, existing.id)) });
});

router.patch('/:id', requirePermission('items:write'), (req, res) => {
  const existing = store.getItem(req.householdId, req.params.id);
  if (!existing) return res.status(404).json({ error: 'not found' });

  const fields = [
    'name', 'category', 'location', 'tag', 'quantity', 'unit', 'purchase_date', 'expiration_date',
    'status', 'notes', 'tracking_mode', 'fill_percent', 'low_stock_threshold', 'barcode',
    'equiv_qty', 'equiv_unit',
  ];
  const updates = {};
  for (const f of fields) {
    if (req.body[f] !== undefined) updates[f] = req.body[f];
  }
  trimTextFields(updates);
  if (updates.name !== undefined && !updates.name) {
    return res.status(400).json({ error: 'name is required' });
  }
  if (updates.status && !VALID_STATUS.includes(updates.status)) {
    return res.status(400).json({ error: `status must be one of ${VALID_STATUS.join(', ')}` });
  }
  if (updates.category && !VALID_CATEGORY.includes(updates.category)) {
    return res.status(400).json({ error: `category must be one of ${VALID_CATEGORY.join(', ')}` });
  }
  if (updates.tracking_mode && !VALID_TRACKING_MODE.includes(updates.tracking_mode)) {
    return res.status(400).json({ error: `tracking_mode must be one of ${VALID_TRACKING_MODE.join(', ')}` });
  }
  if (updates.fill_percent != null && !(updates.fill_percent >= 0 && updates.fill_percent <= 100)) {
    return res.status(400).json({ error: 'fill_percent must be between 0 and 100' });
  }
  if (updates.quantity !== undefined && !(typeof updates.quantity === 'number' && updates.quantity >= 0)) {
    return res.status(400).json({ error: 'quantity must be a number, 0 or more' });
  }
  if (updates.barcode !== undefined) {
    const parsed = readBarcode(updates.barcode);
    if (parsed.error) return res.status(400).json({ error: parsed.error });
    updates.barcode = parsed.value;
  }

  if (updates.equiv_qty !== undefined || updates.equiv_unit !== undefined) {
    // Setting one part alone keeps the other; clearing is both blank.
    const e = readEquiv(
      updates.equiv_qty !== undefined ? updates.equiv_qty : existing.equiv_qty,
      updates.equiv_unit !== undefined ? updates.equiv_unit : existing.equiv_unit,
    );
    if (e.error) return res.status(400).json({ error: e.error });
    updates.equiv_qty = e.qty;
    updates.equiv_unit = e.unit;
  }

  const row = store.updateItem(req.householdId, { ...existing, ...updates });
  if (updates.location) store.ensureName(req.householdId, 'locations', updates.location);
  if (updates.tag) store.ensureName(req.householdId, 'tags', updates.tag);
  // Adding a barcode to an existing item teaches it too.
  // Changing the equivalency of an item with a barcode teaches that too.
  if (updates.barcode || (row.barcode && (updates.equiv_qty !== undefined || updates.equiv_unit !== undefined))) {
    store.rememberProduct(req.householdId, row);
  }

  const changedFields = Object.keys(updates);
  const onlyFillPercentChanged = changedFields.length === 1 && updates.fill_percent !== undefined;
  // `recount: true` marks a direct "this is how much is actually left" set
  // from the row's quick edit, as opposed to an ordinary edit or a +/- tap.
  // It's recorded as its own event type so usage analysis can tell an
  // explicit correction (catching the app up on consumption that happened
  // gradually) apart from consumption at that moment.
  const recountField = req.body.recount === true && changedFields.length === 1
    && ['quantity', 'fill_percent'].includes(changedFields[0]) ? changedFields[0] : null;
  const dateFields = ['purchase_date', 'expiration_date'];
  const onlyDatesChanged = changedFields.length > 0 && changedFields.every((f) => dateFields.includes(f));

  if (recountField) {
    store.recordEvent(req.householdId, existing.id, existing.name, 'recount', {
      field: recountField,
      from: existing[recountField],
      to: updates[recountField],
      unit: recountField === 'fill_percent' ? '%' : existing.unit,
    }, req.username);
  } else if (onlyFillPercentChanged) {
    store.recordEvent(req.householdId, existing.id, existing.name, 'fill_level_set', { from: existing.fill_percent, to: updates.fill_percent }, req.username);
  } else if (onlyDatesChanged) {
    // A date correction (e.g. fixing a wrong expiration) isn't a
    // consumption-pattern signal, so it's deliberately left out of
    // item_events - just noted in the plain text log.
    log(`DATES EDITED "${existing.name}" by ${req.username}: ` + changedFields.map((f) => `${f} ${existing[f] || '(none)'} -> ${updates[f] || '(none)'}`).join(', '));
  } else {
    store.recordEvent(req.householdId, existing.id, existing.name, 'edited', updates, req.username);
  }

  // A new name (or barcode) may now match something on the list.
  const body = serialize(row);
  if (updates.name !== undefined || updates.barcode !== undefined) {
    const ticked = trips.recheckItem(req.householdId, row, req.username);
    if (ticked) {
      log(`RECHECK ticked "${ticked}" for item "${row.name}" by ${req.username} (household ${req.householdId})`);
      body.ticked = ticked;
    }
  }
  res.json(body);
});

// Reduce an active item's quantity by `amount` (or all of it if omitted/>=
// remaining), setting `status` once none is left. Remembers the prior
// status/quantity so a single /undo can reverse this call.
//
// Fill-level items: `quantity` counts units (2 jugs of milk) and
// fill_percent describes only the one that's open - the rest are full.
// Removing units uses up the open one first, so if any are left the next
// one starts at 100%. The old percentage goes in the undo slot.
function reduceQuantity(householdId, id, status, amount, username, extra) {
  const existing = store.getItem(householdId, id);
  if (!existing) return null;

  const removed = amount === undefined || amount === null || amount >= existing.quantity
    ? existing.quantity
    : amount;
  const remaining = existing.quantity - removed;
  const isFill = existing.tracking_mode === 'fill_level';

  const row = store.updateItemQuantity(householdId, existing.id, {
    quantity: remaining,
    status: remaining > 0 ? 'active' : status,
    fillPercent: isFill && remaining > 0 ? 100 : existing.fill_percent,
    prevStatus: existing.status,
    prevQuantity: existing.quantity,
    prevFillPercent: isFill ? existing.fill_percent : null,
    thrownOutDate: remaining > 0 ? existing.thrown_out_date : (extra && extra.thrown_out_date) || null,
  });
  const detail = { quantity: removed, unit: existing.unit };
  if (isFill) detail.open_fill_percent = existing.fill_percent;
  store.recordEvent(householdId, existing.id, existing.name, status, detail, username);
  return row;
}

// POST /api/items/:id/throw-out - log that some or all of an item was thrown out.
// Body: { quantity? } - amount to remove; omit to throw out everything remaining.
router.post('/:id/throw-out', requirePermission('items:write'), (req, res) => {
  if (req.body.quantity !== undefined && !(req.body.quantity > 0)) {
    return res.status(400).json({ error: 'quantity must be a positive number' });
  }
  const thrown_out_date = req.body.thrown_out_date || new Date().toISOString().slice(0, 10);
  const row = reduceQuantity(req.householdId, req.params.id, 'thrown_out', req.body.quantity, req.username, { thrown_out_date });
  if (!row) return res.status(404).json({ error: 'not found' });
  res.json(serialize(row));
});

// POST /api/items/:id/consume - log that some or all of an item was used up.
// Body: { quantity? } - amount to remove; omit to consume everything remaining.
router.post('/:id/consume', requirePermission('items:write'), (req, res) => {
  if (req.body.quantity !== undefined && !(req.body.quantity > 0)) {
    return res.status(400).json({ error: 'quantity must be a positive number' });
  }
  const row = reduceQuantity(req.householdId, req.params.id, 'consumed', req.body.quantity, req.username);
  if (!row) return res.status(404).json({ error: 'not found' });
  res.json(serialize(row));
});

// POST /api/items/:id/undo - reverse the last consume/throw-out call on this item
router.post('/:id/undo', requirePermission('items:write'), (req, res) => {
  const existing = store.getItem(req.householdId, req.params.id);
  if (!existing) return res.status(404).json({ error: 'not found' });
  if (existing.prev_status === null) {
    return res.status(400).json({ error: 'nothing to undo' });
  }

  const row = store.undoItem(req.householdId, existing);
  const detail = { restored_status: existing.prev_status, restored_quantity: existing.prev_quantity };
  if (existing.prev_fill_percent != null) detail.restored_fill_percent = existing.prev_fill_percent;
  store.recordEvent(req.householdId, existing.id, existing.name, 'undo', detail, req.username);
  res.json(serialize(row));
});

router.delete('/:id', requirePermission('items:write'), (req, res) => {
  const existing = store.getItem(req.householdId, req.params.id);
  if (!existing) return res.status(404).json({ error: 'not found' });
  store.deleteItem(req.householdId, existing.id);
  store.recordEvent(req.householdId, existing.id, existing.name, 'deleted', null, req.username);
  res.status(204).end();
});

module.exports = router;
// The low_stock flag, for the shopping list's suggestions.
module.exports.serialize = serialize;
