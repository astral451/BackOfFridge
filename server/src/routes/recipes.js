const express = require('express');
const recipes = require('../recipes');
const cooking = require('../cooking');
const trips = require('../trips');
const { requirePermission } = require('../permissions');
const { log } = require('../logger');

const router = express.Router();

function found(req, res) {
  const id = Number(req.params.id);
  const r = Number.isInteger(id) ? recipes.getRecipe(req.householdId, id) : null;
  if (!r) res.status(404).json({ error: 'Recipe not found' });
  return r;
}

// GET /api/recipes - the list.
router.get('/', (req, res) => res.json(recipes.listRecipes(req.householdId)));

router.post('/', requirePermission('items:write'), (req, res) => {
  const { error, value } = recipes.clean(req.body || {});
  if (error) return res.status(400).json({ error });
  const r = recipes.createRecipe(req.householdId, value, req.username);
  log(`RECIPE ADDED "${r.title}" (${r.ingredients.length} ingredients) by ${req.username} (household ${req.householdId})`);
  res.status(201).json(r);
});

// GET /api/recipes/:id?scale=2 | ?servings=4 - the recipe, amounts scaled.
router.get('/:id', (req, res) => {
  const r = found(req, res);
  if (!r) return;
  const f = recipes.scaleFactor(r, req.query);
  if (f.error) return res.status(400).json({ error: f.error });
  res.json(recipes.scaled(r, f.factor));
});

router.put('/:id', requirePermission('items:write'), (req, res) => {
  const old = found(req, res);
  if (!old) return;
  // Fields the edit form doesn't show are kept unless the client sends them.
  const body = { ...(req.body || {}) };
  for (const k of ['equipment', 'timing', 'nutrition', 'servings_basis']) {
    if (!(k in body)) body[k] = old[k];
  }
  const { error, value } = recipes.clean(body);
  if (error) return res.status(400).json({ error });
  res.json(recipes.replaceRecipe(req.householdId, Number(req.params.id), value));
});

router.delete('/:id', requirePermission('items:write'), (req, res) => {
  const r = found(req, res);
  if (!r) return;
  recipes.deleteRecipe(req.householdId, r.id);
  log(`RECIPE DELETED "${r.title}" by ${req.username} (household ${req.householdId})`);
  res.status(204).end();
});

// GET /api/recipes/:id/check?scale=2 - each ingredient against inventory.
router.get('/:id/check', (req, res) => {
  const r = found(req, res);
  if (!r) return;
  const f = recipes.scaleFactor(r, req.query);
  if (f.error) return res.status(400).json({ error: f.error });
  res.json(recipes.check(req.householdId, r, f.factor));
});

// POST /api/recipes/:id/ingredients/:ingId/link - body { item_id } remembers
// that this ingredient is that inventory product; { item_id: null } clears.
router.post('/:id/ingredients/:ingId/link', requirePermission('items:write'), (req, res) => {
  const r = found(req, res);
  if (!r) return;
  let key = null;
  if (req.body && req.body.item_id != null) {
    const item = recipes.activeItems(req.householdId).find((i) => i.id === Number(req.body.item_id));
    if (!item) return res.status(404).json({ error: 'Item not found' });
    key = recipes.productKey(item.barcode, item.name);
  }
  if (!recipes.linkIngredient(req.householdId, r.id, Number(req.params.ingId), key)) {
    return res.status(404).json({ error: 'Ingredient not found' });
  }
  res.json({ ok: true, item_key: key });
});

// POST /api/recipes/:id/ingredients/:ingId/accept - body { item_id }: this
// product counts for an any-brand ingredient from now on ("Counts as ...?").
router.post('/:id/ingredients/:ingId/accept', requirePermission('items:write'), (req, res) => {
  const r = found(req, res);
  if (!r) return;
  const item = recipes.activeItems(req.householdId).find((i) => i.id === Number(req.body && req.body.item_id));
  if (!item) return res.status(404).json({ error: 'Item not found' });
  if (!recipes.acceptProduct(req.householdId, r.id, Number(req.params.ingId), recipes.productKey(item.barcode, item.name))) {
    return res.status(404).json({ error: 'Ingredient not found' });
  }
  res.json({ ok: true });
});

// POST /api/recipes/:id/missing-to-list?scale=2 - puts what's missing, and
// the shortfall of what's short, on the shopping list. Body { skip: [ingId] }
// leaves some out ("not needed"). Returns { added, already, rows }.
router.post('/:id/missing-to-list', requirePermission('items:write'), (req, res) => {
  const r = found(req, res);
  if (!r) return;
  const f = recipes.scaleFactor(r, req.query);
  if (f.error) return res.status(400).json({ error: f.error });
  const skip = new Set(((req.body && req.body.skip) || []).map(Number));
  const checked = recipes.check(req.householdId, r, f.factor);
  let added = 0;
  const already = [];
  const names = [];
  for (const row of checked.rows) {
    if (skip.has(row.id) || !['missing', 'short', 'cant_compare'].includes(row.status)) continue;
    const qty = row.status === 'short' && row.short_by > 0 ? Math.round(row.short_by * 100) / 100
      : row.status === 'missing' && row.need_qty != null ? Math.round(row.need_qty * 100) / 100 : null;
    const out = trips.addToList(req.householdId, { name: row.name, quantity: qty, unit: qty != null ? row.unit : '', source: 'manual' }, req.username);
    names.push(row.name);
    if (out.added) added += 1; else already.push(row.name);
  }
  if (added) log(`RECIPE "${r.title}": ${added} missing item(s) put on the shopping list by ${req.username} (household ${req.householdId})`);
  res.json({ added, already, names });
});

// POST /api/recipes/:id/cook-plan?scale=2 - body { using: { ingId: [itemId] } }
// (the "Use this" ticks; omitted -> soonest to expire). The review before
// "Cooked it": what would come off which item. Changes nothing.
router.post('/:id/cook-plan', (req, res) => {
  const r = found(req, res);
  if (!r) return;
  const f = recipes.scaleFactor(r, req.query);
  if (f.error) return res.status(400).json({ error: f.error });
  res.json(cooking.plan(req.householdId, r, f.factor, (req.body && req.body.using) || {}));
});

// POST /api/recipes/:id/cooked?scale=2 - body { lines: [{ item_id, deduct }] }
// takes the reviewed amounts off inventory (deduct in the item's own units;
// 0 skips). Returns { event_id, items }; undo with /cooked/:eventId/undo.
router.post('/:id/cooked', requirePermission('items:write'), (req, res) => {
  const r = found(req, res);
  if (!r) return;
  const f = recipes.scaleFactor(r, req.query);
  if (f.error) return res.status(400).json({ error: f.error });
  const lines = req.body && req.body.lines;
  if (!Array.isArray(lines) || lines.some((l) => !l || !Number.isInteger(Number(l.item_id)) || !(Number(l.deduct) >= 0))) {
    return res.status(400).json({ error: 'lines must be [{ item_id, deduct }] with deduct 0 or more' });
  }
  const out = cooking.apply(req.householdId, r, f.factor, lines, req.username);
  if (out.error) return res.status(409).json({ error: out.error });
  log(`COOKED "${r.title}" x${f.factor}: ${out.items.length} item(s) taken off by ${req.username} (household ${req.householdId})`);
  res.json(out);
});

// POST /api/recipes/cooked/:eventId/undo - puts everything one "Cooked it" took back.
router.post('/cooked/:eventId/undo', requirePermission('items:write'), (req, res) => {
  const out = cooking.undo(req.householdId, Number(req.params.eventId), req.username);
  if (out.error) return res.status(out.status).json({ error: out.error });
  log(`COOKED UNDONE (event ${req.params.eventId}) by ${req.username} (household ${req.householdId})`);
  res.json(out);
});

module.exports = router;
