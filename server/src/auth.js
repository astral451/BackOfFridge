const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const db = require('./db');

const SESSION_COOKIE = 'session_token';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 30; // 30 days

function hashPassword(password) {
  return bcrypt.hashSync(password, 10);
}

function verifyPassword(password, hash) {
  return bcrypt.compareSync(password, hash);
}

// The routes use these: bcryptjs does the work in small slices, so one login
// (about 100 ms of hashing) doesn't freeze every other request the way the
// synchronous calls above do. The sync ones stay for scripts and tests.
function hashPasswordAsync(password) {
  return bcrypt.hash(password, 10);
}

// A hash nobody's password matches, compared against when the username
// doesn't exist, so "no such user" takes as long as "wrong password".
const DUMMY_HASH = bcrypt.hashSync('no-such-user-placeholder', 10);

function verifyPasswordAsync(password, hash) {
  return bcrypt.compare(password, hash || DUMMY_HASH).then((ok) => ok && !!hash);
}

// --- Password review ---------------------------------------------------------
// Accounts whose password predates the stronger rules get a 30-day grace
// period (gently asked to change, then required to). See migration 012.

const REVIEW_GRACE_MS = 1000 * 60 * 60 * 24 * 30;

// Called with the plain password right after a successful login (the only
// moment it's in hand). Marks the account ok or weak, and starts the clock
// for a weak one the first time it's seen. An admin account gets no grace:
// its deadline is now.
function reviewPassword(user, password) {
  const { checkPassword } = require('./passwordPolicy');
  const weak = !!checkPassword(password, { username: user.username });
  if (!weak) {
    db.prepare('UPDATE users SET password_ok = 1, password_review_deadline = NULL WHERE id = ?').run(user.id);
    return;
  }
  const existing = db.prepare('SELECT password_review_deadline AS d FROM users WHERE id = ?').get(user.id);
  const deadline = existing.d || new Date(Date.now() + (user.isAdmin ? 0 : REVIEW_GRACE_MS)).toISOString();
  db.prepare('UPDATE users SET password_ok = 0, password_review_deadline = ? WHERE id = ?').run(deadline, user.id);
}

// A password just set to something that passed the rules (change, reset).
function markPasswordOk(userId) {
  db.prepare('UPDATE users SET password_ok = 1, password_review_deadline = NULL WHERE id = ?').run(userId);
}

function createSession(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
  db.prepare(`
    INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)
  `).run(token, userId, expiresAt);
  return token;
}

// Returns the user behind a valid, unexpired session token, else null:
// { userId, username, householdId, status, isAdmin, role }. householdId is
// null for the admin and for pending accounts. Read fresh on every request,
// so approving, rejecting or granting admin takes effect immediately.
function verifySessionToken(token) {
  if (!token) return null;
  const row = db.prepare(`
    SELECT s.user_id AS userId, s.expires_at AS expiresAt, u.username, u.household_id AS householdId,
      u.status, u.is_admin AS isAdmin, u.household_role AS role,
      u.password_ok AS passwordOk, u.password_review_deadline AS passwordDeadline
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token = ?
  `).get(token);
  if (!row) return null;
  if (new Date(row.expiresAt) < new Date()) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    return null;
  }
  const weak = row.passwordOk === 0;
  const deadlineMs = row.passwordDeadline ? Date.parse(row.passwordDeadline) : null;
  return {
    userId: row.userId,
    username: row.username,
    householdId: row.householdId,
    status: row.status,
    isAdmin: row.isAdmin === 1,
    role: row.role,
    // Set once the account's old password has used up its grace period.
    mustChangePassword: weak && deadlineMs !== null && deadlineMs <= Date.now(),
    passwordDeadline: weak ? row.passwordDeadline : null,
  };
}

function destroyUserSessions(userId) {
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
}

function destroySession(token) {
  if (token) db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
}

function parseCookies(req) {
  const header = req.headers.cookie;
  const out = {};
  if (!header) return out;
  header.split(';').forEach((pair) => {
    const idx = pair.indexOf('=');
    if (idx === -1) return;
    out[pair.slice(0, idx).trim()] = decodeURIComponent(pair.slice(idx + 1).trim());
  });
  return out;
}

function getSessionTokenFromReq(req) {
  return parseCookies(req)[SESSION_COOKIE];
}

// Secure flag: only set it when the connection is actually HTTPS - directly,
// or via X-Forwarded-Proto from a TLS-terminating proxy in front of the app
// (e.g. Cloudflare Tunnel). Requires app.set('trust proxy', 1) in index.js
// for req.secure to reflect the forwarded header correctly.
function setSessionCookie(req, res, token) {
  const secure = req.secure || req.get('x-forwarded-proto') === 'https';
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
  ];
  if (secure) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; Path=/; HttpOnly; Max-Age=0`);
}

module.exports = {
  hashPassword,
  verifyPassword,
  hashPasswordAsync,
  verifyPasswordAsync,
  reviewPassword,
  markPasswordOk,
  REVIEW_GRACE_MS,
  createSession,
  verifySessionToken,
  destroySession,
  destroyUserSessions,
  getSessionTokenFromReq,
  setSessionCookie,
  clearSessionCookie,
};
