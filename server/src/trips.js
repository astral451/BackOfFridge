// Shopping trips, shared by a household (migration 006; design in
// features.md, "Trips: shared shopping trips and the shopping list").
// Every function takes the household id and only ever touches that
// household's rows, like store.js.

const crypto = require('crypto');
const db = require('./db');
const { score, THRESHOLD } = require('./namematch');

// An active trip with no save for this long is over.
const IDLE_HOURS = 3;

function requireHousehold(householdId) {
  if (!Number.isInteger(householdId)) throw new Error('household id required');
  return householdId;
}

// Ends the household's active trip if it's gone quiet. Called before
// anything reads or adds to the current trip, so "3 hours idle" needs no
// timer.
function endIdleTrips(householdId) {
  db.prepare(`
    UPDATE trips SET status = 'done', ended_at = last_activity_at
    WHERE household_id = ? AND status = 'active'
      AND last_activity_at < datetime('now', ?)
  `).run(requireHousehold(householdId), `-${IDLE_HOURS} hours`);
}

function getTrip(householdId, id) {
  return db.prepare('SELECT * FROM trips WHERE id = ? AND household_id = ?').get(id, requireHousehold(householdId)) || null;
}

function activeTrip(householdId) {
  endIdleTrips(householdId);
  return db.prepare(`
    SELECT * FROM trips WHERE household_id = ? AND status = 'active'
    ORDER BY started_at DESC LIMIT 1
  `).get(requireHousehold(householdId)) || null;
}

function startTrip(householdId, username) {
  const id = crypto.randomUUID();
  db.prepare(`
    INSERT INTO trips (id, household_id, status, created_by, started_at, last_activity_at)
    VALUES (?, ?, 'active', ?, datetime('now'), datetime('now'))
  `).run(id, requireHousehold(householdId), username || null);
  return getTrip(householdId, id);
}

// Adds a just-saved item to the household's current trip, starting one if
// there isn't one. Both people's phones save into the same trip.
// If the item is already on the trip's rows or on the shopping list (same
// barcode, or same name ignoring case and spaces), that row is ticked off
// instead: it gets the item and the time, and keeps the name it was
// listed under. A row that is only a close match is NOT ticked; it comes
// back in `maybe` so the app can ask "Is this on your list as ...?" and
// the answer goes to confirmListed.
// Returns { id, count, todo, ticked, maybe } - ticked is the row's name
// (if any), maybe is [{ id, name, on_list }] of close-but-not-exact rows.
const recordBought = db.transaction((householdId, item, username, { startTrip: start = true } = {}) => {
  const list = plannedTrip(householdId);
  let trip = activeTrip(householdId);
  // "No, I'm not starting a trip": nobody is told anyone is shopping, but
  // the list still gets ticked and close matches still asked about.
  if (!trip && !start) {
    const listed = list && findListed(list.id, item);
    if (listed) {
      db.prepare("UPDATE trip_entries SET item_id = ?, bought_at = datetime('now'), added_by = COALESCE(?, added_by) WHERE id = ?")
        .run(item.id, username || null, listed.id);
    }
    const maybe = listed || !list ? [] : findSimilarListed([list.id], item).map((r) => ({ id: r.id, name: r.name, on_list: true }));
    return { id: null, count: 0, todo: list ? todoCount(list.id) : 0, ticked: listed ? listed.name : null, maybe };
  }
  trip = trip || startTrip(householdId, username);
  const listed = findListed(trip.id, item) || (list && findListed(list.id, item));
  if (listed) {
    db.prepare(`
      UPDATE trip_entries SET item_id = ?, bought_at = datetime('now'), added_by = COALESCE(?, added_by)
      WHERE id = ?
    `).run(item.id, username || null, listed.id);
  } else {
    db.prepare(`
      INSERT INTO trip_entries (trip_id, household_id, name, barcode, quantity, unit, item_id, added_by, bought_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
    `).run(trip.id, householdId, item.name, item.barcode || null, item.quantity, item.unit || '', item.id, username || null);
  }
  db.prepare("UPDATE trips SET last_activity_at = datetime('now') WHERE id = ?").run(trip.id);
  const maybe = listed ? [] : findSimilarListed([trip.id, list && list.id].filter(Boolean), item)
    .map((r) => ({ id: r.id, name: r.name, on_list: !!list && r.trip_id === list.id }));
  return { id: trip.id, count: boughtCount(trip.id), todo: todoCount(trip.id), ticked: listed ? listed.name : null, maybe };
});

// The answer to "Is this on your list as ...?": ties a saved item to an
// unticked row and ticks it. The item was already put on the trip as its
// own row when it was saved; that row goes, so it's counted once.
// Returns the ticked row, or null if the row or item isn't this
// household's or the row was already got.
const confirmListed = db.transaction((householdId, entryId, itemId, username) => {
  const entry = getEntry(householdId, entryId);
  const item = db.prepare('SELECT id FROM items WHERE id = ? AND household_id = ?').get(itemId, requireHousehold(householdId));
  if (!entry || !item || entry.bought_at) return null;
  db.prepare('DELETE FROM trip_entries WHERE household_id = ? AND item_id = ? AND id != ? AND source IS NULL')
    .run(householdId, item.id, entry.id);
  db.prepare(`
    UPDATE trip_entries SET item_id = ?, bought_at = datetime('now'), added_by = COALESCE(?, added_by)
    WHERE id = ?
  `).run(item.id, username || null, entry.id);
  return getEntry(householdId, entry.id);
});

// --- Rechecking after a rename -----------------------------------------
// A scan often lands under Open Food Facts' wording ("Peanut butter and
// jelly sandwiches") when the list says "Uncrustables". Once someone
// renames the item (or the list row) so the two agree, they're matched
// then. Only for things bought lately, so an old item being tidied
// up can't tick off a new list row.
const RECHECK_DAYS = 2;

// An item bought lately and not yet ticked against a list row.
function recentUnmatchedItems(householdId, since = null) {
  return db.prepare(`
    SELECT i.* FROM items i
    WHERE i.household_id = ? AND i.created_at >= datetime('now', ?)
      AND (? IS NULL OR i.created_at >= ?)
      AND NOT EXISTS (SELECT 1 FROM trip_entries e WHERE e.item_id = i.id AND e.source IS NOT NULL)
    ORDER BY i.created_at DESC, i.id DESC
  `).all(requireHousehold(householdId), `-${RECHECK_DAYS} days`, since, since);
}

// After an item's name or barcode was edited: if it now matches a row
// still to get (the trip going now, or the list), tick that row.
// Returns the row's name, or null.
function recheckItem(householdId, item, username) {
  if (!recentUnmatchedItems(householdId).some((i) => i.id === item.id)) return null;
  const list = plannedTrip(householdId);
  const active = activeTrip(householdId);
  let listed = (active && findListed(active.id, item)) || (list && findListed(list.id, item));
  // The oldest matching row is the one tried; if even it was written
  // after this was bought, none of them were waiting for it.
  if (!listed || listed.created_at > item.created_at) return null;
  const done = confirmListed(householdId, listed.id, item.id, username);
  return done ? done.name : null;
}

// After a list row was renamed: if a recently bought item now matches
// it, tick it. Returns the item's name, or null.
function recheckEntry(householdId, entryId, username) {
  const entry = getEntry(householdId, entryId);
  if (!entry || entry.bought_at) return null;
  const hit = recentUnmatchedItems(householdId, entry.created_at).find((i) => findListedAmong(entry, i));
  if (!hit) return null;
  return confirmListed(householdId, entry.id, hit.id, username) ? hit.name : null;
}

function findListedAmong(entry, item) {
  return (entry.barcode && entry.barcode === item.barcode)
    || entry.name.trim().toLowerCase() === String(item.name).trim().toLowerCase();
}

// List rows on the trip not got yet.
function todoCount(tripId) {
  return db.prepare('SELECT COUNT(*) AS n FROM trip_entries WHERE trip_id = ? AND bought_at IS NULL').get(tripId).n;
}

// The oldest unticked row on the trip that is this product.
function findListed(tripId, item) {
  return db.prepare(`
    SELECT * FROM trip_entries
    WHERE trip_id = ? AND bought_at IS NULL
      AND ((barcode IS NOT NULL AND barcode = ?) OR LOWER(TRIM(name)) = LOWER(TRIM(?)))
    ORDER BY id LIMIT 1
  `).get(tripId, item.barcode || null, item.name) || null;
}

// Close matches when nothing matches exactly: the unticked rows on these
// trips (the trip going now, the shopping list) whose names are closest
// to the saved item's ("Pie crust" listed, "Pie crusts" bought; "Pure
// sparkling water" listed, "Sparkling Natural Mineral Water" bought).
// Same fuzzy score as barcode linking; best first, at most MAX. These
// are only offered to the user, never ticked on their own.
function findSimilarListed(tripIds, item, max = 3) {
  const rows = tripIds.flatMap((id) => db.prepare('SELECT * FROM trip_entries WHERE trip_id = ? AND bought_at IS NULL ORDER BY id').all(id));
  return rows
    .map((r) => ({ r, sc: score(r.name, item.name) }))
    .filter((x) => x.sc >= THRESHOLD)
    .sort((x, y) => y.sc - x.sc)
    .slice(0, max)
    .map((x) => x.r);
}

// How many items this trip has saved (rows ticked off by hand without
// saving anything don't count).
function boughtCount(tripId) {
  return db.prepare('SELECT COUNT(*) AS n FROM trip_entries WHERE trip_id = ? AND item_id IS NOT NULL').get(tripId).n;
}

// A trip and its rows for the trip page. Bought rows come newest first,
// showing the item as it is now (renamed, moved, used up...), or the
// trip's own record if the item has since been deleted.
function tripView(householdId, trip) {
  if (!trip) return null;
  const entries = db.prepare(`
    SELECT e.id, e.name AS entry_name, e.barcode AS entry_barcode, e.quantity AS entry_quantity,
      e.unit AS entry_unit, e.source, e.item_id, e.added_by, e.created_at, e.bought_at,
      i.id AS current_id, i.name, i.quantity, i.unit, i.location, i.expiration_date, i.status, i.barcode
    FROM trip_entries e
    LEFT JOIN items i ON i.id = e.item_id AND i.household_id = e.household_id
    WHERE e.trip_id = ? AND e.household_id = ?
    ORDER BY e.bought_at IS NULL DESC, e.bought_at DESC, e.created_at DESC, e.id DESC
  `).all(trip.id, requireHousehold(householdId)).map((r) => ({
    id: r.id,
    item_id: r.item_id,
    deleted: r.item_id != null && r.current_id == null,
    name: r.current_id != null ? r.name : r.entry_name,
    barcode: r.current_id != null ? r.barcode : r.entry_barcode,
    quantity: r.current_id != null ? r.quantity : r.entry_quantity,
    unit: r.current_id != null ? r.unit : r.entry_unit,
    location: r.current_id != null ? r.location : null,
    expiration_date: r.current_id != null ? r.expiration_date : null,
    status: r.current_id != null ? r.status : null,
    source: r.source,
    added_by: r.added_by,
    created_at: r.created_at,
    bought_at: r.bought_at,
  }));
  return {
    id: trip.id,
    status: trip.status,
    created_at: trip.created_at,
    started_at: trip.started_at,
    ended_at: trip.ended_at,
    count: entries.filter((e) => e.item_id != null).length,
    entries,
  };
}

function endTrip(householdId, id) {
  const result = db.prepare(`
    UPDATE trips SET status = 'done', ended_at = datetime('now')
    WHERE id = ? AND household_id = ? AND status = 'active'
  `).run(id, requireHousehold(householdId));
  return result.changes > 0;
}

// --- The shopping list: a 'planned' trip --------------------------------
// One list per household for now (the UUID leaves room for more).

function plannedTrip(householdId) {
  return db.prepare(`
    SELECT * FROM trips WHERE household_id = ? AND status = 'planned'
    ORDER BY created_at DESC LIMIT 1
  `).get(requireHousehold(householdId)) || null;
}

function getEntry(householdId, id) {
  return db.prepare('SELECT * FROM trip_entries WHERE id = ? AND household_id = ?').get(id, requireHousehold(householdId)) || null;
}

const SOURCES = ['used', 'low_stock', 'expiring', 'manual'];

// Adds a row to the household's shopping list, starting the list if
// there isn't one. The same product already on it (barcode, or name
// ignoring case) isn't added twice; that row is returned instead.
// Returns { entry, added }.
const addToList = db.transaction((householdId, { name, barcode = null, quantity = null, unit = '', source = 'manual' }, username) => {
  let trip = plannedTrip(householdId);
  if (!trip) {
    const id = crypto.randomUUID();
    db.prepare("INSERT INTO trips (id, household_id, status, created_by) VALUES (?, ?, 'planned', ?)")
      .run(id, householdId, username || null);
    trip = getTrip(householdId, id);
  }
  return addEntry(householdId, trip, { name, barcode, quantity, unit, source }, username);
});

// Adds a row not got yet to `trip` (the list, or the trip going now),
// unless that product is already waiting on it. Returns { entry, added }.
function addEntry(householdId, trip, { name, barcode = null, quantity = null, unit = '', source = 'manual' }, username) {
  const existing = findListed(trip.id, { name, barcode });
  if (existing) return { entry: existing, added: false };
  const result = db.prepare(`
    INSERT INTO trip_entries (trip_id, household_id, name, barcode, quantity, unit, source, added_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(trip.id, householdId, name, barcode, quantity, unit || '', SOURCES.includes(source) ? source : 'manual', username || null);
  return { entry: getEntry(householdId, result.lastInsertRowid), added: true };
}

// "Forgot something?": someone at home adds to the trip going now (or to
// the list). Not to a trip that's over. Returns null if it can't be.
const addToTrip = db.transaction((householdId, tripId, fields, username) => {
  endIdleTrips(householdId);
  const trip = getTrip(householdId, tripId);
  if (!trip || trip.status === 'done') return null;
  return addEntry(householdId, trip, fields, username);
});

// One line per trip for the Lists page: how many got (saved), ticked by
// hand, still to get (or, once it's over, not found), who shopped, and
// the first few names still to get.
function tripSummary(trip) {
  if (!trip) return null;
  const c = db.prepare(`
    SELECT
      SUM(item_id IS NOT NULL) AS got,
      SUM(item_id IS NULL AND bought_at IS NOT NULL) AS ticked,
      SUM(bought_at IS NULL) AS todo,
      SUM(source IS NOT NULL) AS listed,
      SUM(source IS NOT NULL AND bought_at IS NOT NULL) AS listed_got
    FROM trip_entries WHERE trip_id = ?
  `).get(trip.id);
  const people = db.prepare(`
    SELECT added_by FROM trip_entries
    WHERE trip_id = ? AND bought_at IS NOT NULL AND added_by IS NOT NULL
    GROUP BY added_by ORDER BY MIN(bought_at)
  `).all(trip.id).map((r) => r.added_by);
  const waiting = db.prepare(`
    SELECT name, quantity, unit FROM trip_entries
    WHERE trip_id = ? AND bought_at IS NULL ORDER BY created_at DESC, id DESC LIMIT 6
  `).all(trip.id);
  return {
    id: trip.id,
    status: trip.status,
    created_at: trip.created_at,
    started_at: trip.started_at,
    last_activity_at: trip.last_activity_at,
    ended_at: trip.ended_at,
    got: c.got || 0,
    ticked: c.ticked || 0,
    todo: c.todo || 0,
    listed: c.listed || 0,
    listed_got: c.listed_got || 0,
    people,
    waiting,
  };
}

// Everything for the Lists page: the trip going now, the shopping list,
// and past trips (newest first; ones with nothing on them are left out).
function overview(householdId, { limit = 20, before = null } = {}) {
  const past = db.prepare(`
    SELECT t.* FROM trips t
    WHERE t.household_id = ? AND t.status = 'done'
      AND EXISTS (SELECT 1 FROM trip_entries e WHERE e.trip_id = t.id)
      AND (? IS NULL OR COALESCE(t.started_at, t.created_at) < ?)
    ORDER BY COALESCE(t.started_at, t.created_at) DESC
    LIMIT ?
  `).all(requireHousehold(householdId), before, before, limit + 1);
  return {
    active: tripSummary(activeTrip(householdId)),
    planned: tripSummary(plannedTrip(householdId)),
    past: past.slice(0, limit).map(tripSummary),
    more: past.length > limit,
  };
}

// Quantity and unit on a list row (null quantity: "some").
function updateEntry(householdId, id, { quantity, unit }) {
  db.prepare('UPDATE trip_entries SET quantity = ?, unit = ? WHERE id = ? AND household_id = ?')
    .run(quantity, unit || '', id, requireHousehold(householdId));
  return getEntry(householdId, id);
}

// Renames a list row that isn't bought yet. Returns the row, or null.
function renameEntry(householdId, id, name) {
  const r = db.prepare('UPDATE trip_entries SET name = ? WHERE id = ? AND household_id = ? AND bought_at IS NULL')
    .run(name, id, requireHousehold(householdId));
  return r.changes ? getEntry(householdId, id) : null;
}

// Takes a row off the list. Only rows not yet bought.
function removeEntry(householdId, id) {
  return db.prepare('DELETE FROM trip_entries WHERE id = ? AND household_id = ? AND bought_at IS NULL')
    .run(id, requireHousehold(householdId)).changes > 0;
}

// Ticks a list row off by hand (got it, nothing saved), or unticks one
// that was ticked by hand.
function setTicked(householdId, id, ticked) {
  const sql = ticked
    ? "UPDATE trip_entries SET bought_at = datetime('now') WHERE id = ? AND household_id = ? AND item_id IS NULL AND bought_at IS NULL"
    : 'UPDATE trip_entries SET bought_at = NULL WHERE id = ? AND household_id = ? AND item_id IS NULL AND bought_at IS NOT NULL';
  return db.prepare(sql).run(id, requireHousehold(householdId)).changes > 0;
}

// "Start shopping": the list becomes the current trip. If a trip is
// already going (someone started saving first), the list's rows join it
// and the list is used up, so there's still one current trip.
// Returns the active trip.
const startShopping = db.transaction((householdId, listId, username) => {
  const list = getTrip(householdId, listId);
  if (!list || list.status !== 'planned') return null;
  const active = activeTrip(householdId);
  if (active) {
    db.prepare('UPDATE trip_entries SET trip_id = ? WHERE trip_id = ?').run(active.id, list.id);
    db.prepare('DELETE FROM trips WHERE id = ?').run(list.id);
    db.prepare("UPDATE trips SET last_activity_at = datetime('now') WHERE id = ?").run(active.id);
    return getTrip(householdId, active.id);
  }
  db.prepare(`
    UPDATE trips SET status = 'active', started_at = datetime('now'), last_activity_at = datetime('now')
    WHERE id = ?
  `).run(list.id);
  return getTrip(householdId, list.id);
});

module.exports = {
  IDLE_HOURS, activeTrip, getTrip, recordBought, tripView, endTrip,
  plannedTrip, getEntry, confirmListed, recheckItem, recheckEntry, renameEntry, addToList, updateEntry, removeEntry, setTicked, startShopping,
  addToTrip, overview,
};
