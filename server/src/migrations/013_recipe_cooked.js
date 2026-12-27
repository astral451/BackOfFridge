// Migration 013: a record of each "Cooked it", so it can be undone as one
// step. `changes` is JSON: [{ item_id, before, after }] with each item's
// { status, quantity, fill_percent } from before the first use to after the
// last, so an undo can tell whether the item has been touched since.
module.exports = function recipeCooked(db) {
  db.exec(`
    CREATE TABLE recipe_cooked (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      household_id INTEGER NOT NULL REFERENCES households(id),
      recipe_id INTEGER,
      title TEXT NOT NULL,
      scale REAL NOT NULL DEFAULT 1,
      changes TEXT NOT NULL,
      created_by TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      undone_at TEXT
    );
    CREATE INDEX idx_recipe_cooked_household ON recipe_cooked(household_id, created_at);
  `);
};
