// Migration 014: users.row_actions. How this person opens a row's actions on
// the main list ('tap', 'swipe' or 'sheet'). NULL means they haven't chosen,
// and get the default.
module.exports = function rowActions(db) {
  db.exec('ALTER TABLE users ADD COLUMN row_actions TEXT;');
};
