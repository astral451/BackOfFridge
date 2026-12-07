// Migration 007: recipes (docs/recipes-design.md).
//
// - recipes: one per household recipe. steps/equipment/notes/timing/
//   nutrition are JSON text (they're only ever read and written whole).
// - recipe_ingredients: one row per line, in `position` order. A range
//   ("4 to 6 Tbsp") is qty_min/qty_max; an exact amount has them equal; "to
//   taste" has both null. `raw` keeps the line as written. `item_key` is
//   the household's confirmed link to an inventory product (barcode, else
//   'name:' + lowercase name), remembered so the check doesn't re-ask.
//   `always_have` is for things that are just in the house (tap water).
//   `density` is a g/ml override for turning a volume into a weight.
module.exports = function recipes(db) {
  db.exec(`
    CREATE TABLE recipes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      household_id INTEGER NOT NULL REFERENCES households(id),
      title TEXT NOT NULL,
      servings REAL,
      servings_basis TEXT,
      equipment TEXT,
      steps TEXT,
      notes TEXT,
      timing TEXT,
      nutrition TEXT,
      source TEXT,
      created_by TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX idx_recipes_household ON recipes(household_id);

    CREATE TABLE recipe_ingredients (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      recipe_id INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
      household_id INTEGER NOT NULL REFERENCES households(id),
      position INTEGER NOT NULL,
      raw TEXT,
      name TEXT NOT NULL,
      qty_min REAL,
      qty_max REAL,
      unit TEXT NOT NULL DEFAULT '',
      prep TEXT,
      note_ref TEXT,
      alternatives TEXT,
      scales_with TEXT,
      always_have INTEGER NOT NULL DEFAULT 0,
      item_key TEXT,
      density REAL
    );
    CREATE INDEX idx_recipe_ingredients_recipe ON recipe_ingredients(recipe_id, position);
  `);
};
