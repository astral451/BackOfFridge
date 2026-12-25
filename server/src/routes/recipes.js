const express = require('express');
const recipes = require('../recipes');
const trips = require('../trips');
const cooked = require('../cooked');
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

// The recipe's photo. The browser shrinks it before sending (about 1200px
// wide), so this limit is generous. Type is checked from the bytes.
const rawImage = express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: '6mb' });

router.get('/:id/image', (req, res) => {
  const r = found(req, res);
  if (!r) return;
  const img = recipes.getImage(req.householdId, r.id);
  if (!img) return res.status(404).json({ error: 'No photo' });
  res.set({ 'Content-Type': img.mime, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff' });
  res.send(img.data);
});

router.put('/:id/image', requirePermission('items:write'), rawImage, (req, res) => {
  const r = found(req, res);
  if (!r) return;
  const mime = recipes.sniffImage(req.body);
  if (!mime) return res.status(400).json({ error: 'That doesn\u2019t look like a photo (JPEG, PNG or WebP).' });
  recipes.setImage(req.householdId, r.id, mime, req.body);
  log(`RECIPE PHOTO "${r.title}" (${Math.round(req.body.length / 1024)} KB) by ${req.username} (household ${req.householdId})`);
  res.json({ ok: true });
});

router.delete('/:id/image', requirePermission('items:write'), (req, res) => {
  const r = found(req, res);
  if (!r) return;
  recipes.deleteImage(req.householdId, r.id);
  res.status(204).end();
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

// POST /api/recipes/:id/cooked?scale=2 - "Cooked it": takes what was used out
// of inventory. Body { uses: [{ ingredient_id, item_id, amount, include? }] },
// amount in the ingredient's own (scaled) unit. ?dry=1 previews without
// changing anything. Returns { results, cooked_id }.
router.post('/:id/cooked', requirePermission('items:write'), (req, res) => {
  const r = found(req, res);
  if (!r) return;
  const f = recipes.scaleFactor(r, req.query);
  if (f.error) return res.status(400).json({ error: f.error });
  const uses = Array.isArray(req.body && req.body.uses) ? req.body.uses : [];
  if (uses.some((u) => !u || !Number.isInteger(Number(u.item_id)) || !Number.isInteger(Number(u.ingredient_id)) || !(Number(u.amount) >= 0))) {
    return res.status(400).json({ error: 'Each use needs an ingredient, an item and an amount.' });
  }
  const dry = req.query.dry === '1';
  const out = cooked.run(req.householdId, r, uses, { apply: !dry, username: req.username, scale: f.factor });
  if (!dry) log(`RECIPE COOKED "${r.title}" x${f.factor}: ${out.results.filter((x) => x.status === 'ok').length} item(s) updated by ${req.username} (household ${req.householdId})`);
  res.json(out);
});

// POST /api/recipes/cooked/:cookedId/undo - puts back what that cook took.
router.post('/cooked/:cookedId/undo', requirePermission('items:write'), (req, res) => {
  const out = cooked.undo(req.householdId, Number(req.params.cookedId), req.username);
  if (!out) return res.status(404).json({ error: 'Not found' });
  res.json(out);
});

// POST /api/recipes/cooked/:cookedId/adjust - the math said one thing, the
// jug says another. Body { item_id, quantity, fill_percent? }: what is
// really left of an item that cook changed.
router.post('/cooked/:cookedId/adjust', requirePermission('items:write'), (req, res) => {
  const b = req.body || {};
  const out = cooked.adjust(req.householdId, Number(req.params.cookedId), b.item_id, b, req.username);
  if (out.error) return res.status(out.status).json({ error: out.error });
  res.json({ ok: true, after: out.after });
});

// POST /api/recipes/:id/ingredients/:ingId/sub - body { note }: what you used
// instead, noted while cooking. An empty note clears it.
router.post('/:id/ingredients/:ingId/sub', requirePermission('items:write'), (req, res) => {
  const r = found(req, res);
  if (!r) return;
  const note = String((req.body && req.body.note) || '').trim().slice(0, 200);
  if (!recipes.setSubNote(req.householdId, r.id, Number(req.params.ingId), note)) {
    return res.status(404).json({ error: 'Ingredient not found' });
  }
  res.json({ ok: true, sub_note: note || null });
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

module.exports = router;
