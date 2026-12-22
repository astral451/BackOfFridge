// Migration 012: login throttling and password review.
//
// auth_throttle holds the failed-attempt counters behind the login timer
// (see throttle.js). It's in the database, not memory, so a restart (which
// restart.sh does on every update) doesn't give an attacker a fresh start,
// and so the admin page can list and clear lockouts.
//
// users gains two columns for moving existing accounts to the stronger
// password rules without locking anyone out:
//   password_ok               NULL = not checked yet (checked at the next
//                             login, when the password is in hand), 1 = meets
//                             today's rules, 0 = doesn't.
//   password_review_deadline  set on the first login after the rules change
//                             (30 days out). Until then a weak password gets
//                             a gentle "please change it"; after it, a
//                             required change.
module.exports = function security(db) {
  db.exec(`
    CREATE TABLE auth_throttle (
      key TEXT PRIMARY KEY,
      scope TEXT NOT NULL,
      label TEXT,
      ip TEXT,
      fails INTEGER NOT NULL DEFAULT 0,
      window_start INTEGER NOT NULL,
      locked_until INTEGER NOT NULL DEFAULT 0,
      lockouts INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL
    );
    ALTER TABLE users ADD COLUMN password_ok INTEGER;
    ALTER TABLE users ADD COLUMN password_review_deadline TEXT;
  `);
};
