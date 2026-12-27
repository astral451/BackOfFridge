// Migration 012: one photo per recipe. Stored in the database (the browser
// shrinks it first, so it is a few hundred KB) so the ./data backup that
// restart.sh takes covers it. Kept out of `recipes` so list and view
// queries never drag the picture along.
module.exports = function recipeImages(db) {
  db.exec(`
    CREATE TABLE recipe_images (
      recipe_id INTEGER PRIMARY KEY REFERENCES recipes(id) ON DELETE CASCADE,
      household_id INTEGER NOT NULL REFERENCES households(id),
      mime TEXT NOT NULL,
      data BLOB NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
};
