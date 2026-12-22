// The login timer: counts failed attempts and pauses an address (or a
// username from an address) after too many, so a script can't sit guessing
// passwords or invite codes. Counters live in the auth_throttle table so they
// survive restarts and show on the admin page.
//
// How a rule works: `limit` failures inside `windowMs` starts a pause of
// `lockMs`. Each further pause for the same key within a day doubles, up to
// `maxLockMs`. A success clears that key's counter.

const db = require('./db');

const MIN = 60 * 1000;
const RULES = {
  // One username, from one address. 5 mistakes in 15 minutes, then 15 minutes' wait.
  login_user: { limit: 5, windowMs: 15 * MIN, lockMs: 15 * MIN, maxLockMs: 60 * MIN },
  // Anyone trying many usernames from one address.
  login_ip: { limit: 20, windowMs: 15 * MIN, lockMs: 15 * MIN, maxLockMs: 60 * MIN },
  // Wrong or made-up invite codes, checked live or on signup.
  code_ip: { limit: 10, windowMs: 15 * MIN, lockMs: 15 * MIN, maxLockMs: 60 * MIN },
  // Signup attempts that were refused (bad code, taken name, weak password).
  signup_ip: { limit: 10, windowMs: 15 * MIN, lockMs: 15 * MIN, maxLockMs: 60 * MIN },
  // Accounts created from one address: a ceiling on bulk signups.
  signup_made: { limit: 15, windowMs: 60 * MIN, lockMs: 60 * MIN, maxLockMs: 60 * MIN },
  // Wrong "current password" when changing a password.
  password_user: { limit: 5, windowMs: 15 * MIN, lockMs: 15 * MIN, maxLockMs: 60 * MIN },
};
const LOCKOUT_MEMORY_MS = 24 * 60 * MIN;

let clock = () => Date.now();
// For tests: replace the clock so waiting out a pause doesn't take 15 minutes.
function setClock(fn) { clock = fn || (() => Date.now()); }

function get(key) {
  return db.prepare('SELECT * FROM auth_throttle WHERE key = ?').get(key);
}

// Seconds left in a pause on this key, or 0 if it isn't paused.
function retryAfterSeconds(key) {
  const row = get(key);
  if (!row) return 0;
  const left = row.locked_until - clock();
  return left > 0 ? Math.ceil(left / 1000) : 0;
}

// Longest remaining pause across several keys (0 = none).
function worstRetryAfter(keys) {
  return Math.max(0, ...keys.map(retryAfterSeconds));
}

// Records one failure. Returns { locked, retryAfter, attemptsLeft }.
function recordFailure(key, ruleName, { label = null, ip = null } = {}) {
  const rule = RULES[ruleName];
  const now = clock();
  let row = get(key);
  if (!row) {
    db.prepare(`
      INSERT INTO auth_throttle (key, scope, label, ip, fails, window_start, locked_until, lockouts, updated_at)
      VALUES (?, ?, ?, ?, 0, ?, 0, 0, ?)
    `).run(key, ruleName, label, ip, now, now);
    row = get(key);
  }
  let { fails, window_start: windowStart, lockouts } = row;
  if (now - windowStart > rule.windowMs) { fails = 0; windowStart = now; }
  if (now - row.updated_at > LOCKOUT_MEMORY_MS) lockouts = 0;
  fails += 1;

  let lockedUntil = row.locked_until;
  let locked = false;
  if (fails >= rule.limit) {
    lockouts += 1;
    const wait = Math.min(rule.lockMs * 2 ** (lockouts - 1), rule.maxLockMs);
    lockedUntil = now + wait;
    fails = 0;
    windowStart = now;
    locked = true;
  }
  db.prepare(`
    UPDATE auth_throttle SET fails = ?, window_start = ?, locked_until = ?, lockouts = ?, updated_at = ?,
      label = COALESCE(?, label), ip = COALESCE(?, ip) WHERE key = ?
  `).run(fails, windowStart, lockedUntil, lockouts, now, label, ip, key);
  prune(now);
  return {
    locked,
    retryAfter: locked ? Math.ceil((lockedUntil - now) / 1000) : 0,
    attemptsLeft: locked ? 0 : rule.limit - fails,
  };
}

// A success wipes the counter, so mistakes don't add up across days.
function clear(key) {
  db.prepare('DELETE FROM auth_throttle WHERE key = ?').run(key);
}

function prune(now) {
  db.prepare('DELETE FROM auth_throttle WHERE updated_at < ? AND locked_until < ?').run(now - LOCKOUT_MEMORY_MS, now);
}

// For the admin page: everything currently paused, then counters that have
// failures in their window but aren't paused yet.
function listActive() {
  const now = clock();
  prune(now);
  const rows = db.prepare('SELECT * FROM auth_throttle ORDER BY updated_at DESC').all();
  const shape = (r) => ({
    key: r.key, scope: r.scope, label: r.label, ip: r.ip, fails: r.fails, lockouts: r.lockouts,
    lockedUntil: r.locked_until > now ? new Date(r.locked_until).toISOString() : null,
    retryAfter: r.locked_until > now ? Math.ceil((r.locked_until - now) / 1000) : 0,
    lastAttempt: new Date(r.updated_at).toISOString(),
  });
  return {
    locked: rows.filter((r) => r.locked_until > now).map(shape),
    watching: rows.filter((r) => r.locked_until <= now && r.fails > 0 && now - r.window_start <= RULES[r.scope].windowMs).map(shape),
  };
}

function unlock(key) {
  return db.prepare('DELETE FROM auth_throttle WHERE key = ?').run(key).changes > 0;
}

function describeWait(seconds) {
  const mins = Math.ceil(seconds / 60);
  if (seconds < 90) return `${seconds} seconds`;
  return mins === 1 ? '1 minute' : `${mins} minutes`;
}

// --- Which address is this? -------------------------------------------------

function isPrivateAddress(addr) {
  const a = (addr || '').replace(/^::ffff:/, '');
  return a === '::1' || a === '127.0.0.1' || /^127\./.test(a) || /^10\./.test(a) || /^192\.168\./.test(a) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(a) || /^f[cd][0-9a-f]{2}:/i.test(a) || /^fe80:/i.test(a);
}

// Behind the Cloudflare Tunnel every request arrives from the tunnel
// container, so the real visitor is in the CF-Connecting-IP header. That
// header is only believed when the request itself came from a private
// address (the tunnel, or home wifi), never from the open internet.
function clientIp(req) {
  const remote = (req.socket && req.socket.remoteAddress) || '';
  const cf = req.headers['cf-connecting-ip'];
  if (cf && isPrivateAddress(remote)) return String(cf).trim().slice(0, 64);
  return String(req.ip || remote).replace(/^::ffff:/, '');
}

module.exports = {
  RULES, setClock, retryAfterSeconds, worstRetryAfter, recordFailure, clear, listActive, unlock, describeWait,
  clientIp, isPrivateAddress,
};
