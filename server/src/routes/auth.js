const express = require('express');
const db = require('../db');
const auth = require('../auth');
const households = require('../households');
const throttle = require('../throttle');
const policy = require('../passwordPolicy');
const { log } = require('../logger');

const router = express.Router();

// Express 4 doesn't catch a rejected promise from an async handler.
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// Answers 429 with a "try again in N minutes" message, and logs it.
function refuse(req, res, what, seconds) {
  log(`THROTTLED ${what} from ${req.clientIp} - paused for ${seconds}s more`);
  res.set('Retry-After', String(seconds));
  return res.status(429).json({
    error: `Too many attempts. Please wait ${throttle.describeWait(seconds)} and try again.`,
    retryAfterSeconds: seconds,
  });
}

// What the front end needs to know about the logged-in user to decide where
// to send them: the inventory, the "waiting for approval" page, or the admin
// page.
function describeUser(session) {
  const household = session.householdId ? households.getHousehold(session.householdId) : null;
  return {
    username: session.username,
    status: session.status,
    isAdmin: session.isAdmin,
    household: household ? { id: household.id, name: household.name } : null,
    // Present when the password predates the stronger rules: the front end
    // asks the person to change it, and from the deadline on requires it.
    passwordNotice: session.passwordDeadline
      ? { deadline: session.passwordDeadline, mustChange: session.mustChangePassword }
      : null,
  };
}

// GET /api/auth/password-policy - the rules and the plain-English hint shown
// beside every password box, so the wording lives in one place.
router.get('/password-policy', (req, res) => {
  res.json({ minLength: policy.MIN_LENGTH, maxLength: policy.MAX_BYTES, hint: policy.HINT });
});

// POST /api/auth/check-code - body: { code }. Tells the signup form what an
// invite code means, so it can ask for a household name when the code
// creates a new household, or show which household it joins.
router.post('/check-code', (req, res) => {
  const key = `code:${req.clientIp}`;
  const wait = throttle.retryAfterSeconds(key);
  if (wait) return refuse(req, res, 'invite-code check', wait);
  const found = households.lookupCode(req.body.code);
  if (!found) {
    const result = throttle.recordFailure(key, 'code_ip', { label: 'invite codes', ip: req.clientIp });
    log(`INVITE CODE NOT RECOGNISED from ${req.clientIp}`);
    if (result.locked) return refuse(req, res, 'invite-code check', result.retryAfter);
    return res.status(404).json({ error: 'invite code not recognised' });
  }
  if (found.type === 'join') return res.json({ type: 'join', householdName: found.household.name });
  res.json({ type: 'new_household' });
});

// POST /api/auth/signup - body: { username, password, code?, householdName? }
//   - code is a household's invite code: join that household.
//   - code is an unused new-household code (from the admin): create a
//     household named householdName and become its first member.
//   - no code: the account is created as pending, with no household and no
//     access to any data, until the admin approves it.
router.post('/signup', wrap(async (req, res) => {
  const username = (req.body.username || '').trim();
  const password = req.body.password || '';
  const rawCode = (req.body.code || '').trim();

  const codeKey = `code:${req.clientIp}`;
  const failKey = `signup:${req.clientIp}`;
  const madeKey = `signup-made:${req.clientIp}`;
  const wait = throttle.worstRetryAfter([codeKey, failKey, madeKey]);
  if (wait) return refuse(req, res, 'signup', wait);

  // A refused signup counts toward a pause; so does a wrong invite code
  // (which also counts for the live check on the signup form).
  const rejectSignup = (status, error, { codeProblem = false } = {}) => {
    const r = throttle.recordFailure(failKey, 'signup_ip', { label: 'signups', ip: req.clientIp });
    const c = codeProblem ? throttle.recordFailure(codeKey, 'code_ip', { label: 'invite codes', ip: req.clientIp }) : null;
    if (r.locked || (c && c.locked)) return refuse(req, res, 'signup', Math.max(r.retryAfter, c ? c.retryAfter : 0));
    return res.status(status).json({ error });
  };

  if (!username) return rejectSignup(400, 'username is required');
  const weak = policy.checkPassword(password, { username });
  if (weak) return rejectSignup(400, weak);

  const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
  if (existing) return rejectSignup(409, 'that username is already taken');

  const found = rawCode ? households.lookupCode(rawCode) : null;
  if (rawCode && !found) return rejectSignup(400, 'invite code not recognised', { codeProblem: true });
  const householdName = (req.body.householdName || '').trim();
  if (found && found.type === 'new_household' && !householdName) {
    return rejectSignup(400, 'household name is required for a new household');
  }

  const passwordHash = await auth.hashPasswordAsync(password);
  const insertUser = db.prepare(`
    INSERT INTO users (username, password_hash, household_id, status, password_ok) VALUES (?, ?, ?, ?, 1)
  `);

  let householdId = null;
  let userId;
  try {
    userId = db.transaction(() => {
      if (!found) {
        return insertUser.run(username, passwordHash, null, 'pending').lastInsertRowid;
      }
      if (found.type === 'join') {
        householdId = found.household.id;
        return insertUser.run(username, passwordHash, householdId, 'active').lastInsertRowid;
      }
      householdId = households.createHousehold(householdName).id;
      const id = insertUser.run(username, passwordHash, householdId, 'active').lastInsertRowid;
      households.markNewHouseholdCodeUsed(found.code, id, householdId);
      return id;
    })();
  } catch (err) {
    // Two signups for the same name (or the same one-use code) at once: the
    // second finds the first already stored.
    if (String(err.code).startsWith('SQLITE_CONSTRAINT')) return rejectSignup(409, 'that username is already taken');
    throw err;
  }

  // A cap on how many accounts one address can create in an hour.
  throttle.recordFailure(madeKey, 'signup_made', { label: 'accounts created', ip: req.clientIp });

  const token = auth.createSession(userId);
  auth.setSessionCookie(req, res, token);
  if (!found) {
    log(`SIGNUP PENDING "${username}" from ${req.clientIp} - waiting for admin approval`);
  } else if (found.type === 'join') {
    log(`SIGNUP "${username}" from ${req.clientIp} joined household ${householdId}`);
  } else {
    log(`SIGNUP "${username}" from ${req.clientIp} created household ${householdId} "${householdName}"`);
  }
  res.status(201).json(describeUser(auth.verifySessionToken(token)));
}));

// POST /api/auth/login - body: { username, password }
router.post('/login', wrap(async (req, res) => {
  const username = (req.body.username || '').trim();
  const password = req.body.password || '';

  // Two counters: this username from this address (5 mistakes), and this
  // address trying any usernames (20). While either is paused the password
  // isn't even checked, so a script can't tell when it guessed right.
  const userKey = `login:${username.toLowerCase().slice(0, 80)}|${req.clientIp}`;
  const ipKey = `login-ip:${req.clientIp}`;
  const wait = throttle.worstRetryAfter([userKey, ipKey]);
  if (wait) return refuse(req, res, `login as "${username}"`, wait);

  const user = db.prepare(`
    SELECT id, username, password_hash, status, is_admin AS isAdmin FROM users WHERE username = ?
  `).get(username);
  const valid = await auth.verifyPasswordAsync(password, user && user.password_hash);
  if (!user || !valid) {
    log(`LOGIN FAILED "${username}" from ${req.clientIp}`);
    const a = throttle.recordFailure(userKey, 'login_user', { label: username, ip: req.clientIp });
    const b = throttle.recordFailure(ipKey, 'login_ip', { label: 'any username', ip: req.clientIp });
    if (a.locked || b.locked) return refuse(req, res, `login as "${username}"`, Math.max(a.retryAfter, b.retryAfter));
    const body = { error: 'invalid username or password' };
    if (a.attemptsLeft <= 2) body.attemptsLeft = a.attemptsLeft;
    return res.status(401).json(body);
  }
  throttle.clear(userKey);
  if (user.status === 'rejected') {
    log(`LOGIN REFUSED "${username}" from ${req.clientIp} - account is blocked`);
    return res.status(403).json({ error: 'this account doesn\'t have access; ask the admin' });
  }

  // The password is in hand only now: check it against today's rules.
  auth.reviewPassword(user, password);

  const token = auth.createSession(user.id);
  auth.setSessionCookie(req, res, token);
  log(`LOGIN "${username}" from ${req.clientIp}`);
  res.json(describeUser(auth.verifySessionToken(token)));
}));

// POST /api/auth/logout
router.post('/logout', (req, res) => {
  auth.destroySession(auth.getSessionTokenFromReq(req));
  auth.clearSessionCookie(res);
  res.status(204).end();
});

// POST /api/auth/change-password - body: { currentPassword, newPassword }.
// Keeps this session logged in and logs out every other one.
router.post('/change-password', wrap(async (req, res) => {
  const token = auth.getSessionTokenFromReq(req);
  const session = auth.verifySessionToken(token);
  if (!session) return res.status(401).json({ error: 'not logged in' });
  const currentPassword = req.body.currentPassword || '';
  const newPassword = req.body.newPassword || '';

  const key = `password:${session.userId}|${req.clientIp}`;
  const wait = throttle.retryAfterSeconds(key);
  if (wait) return refuse(req, res, `password change for "${session.username}"`, wait);

  const weak = policy.checkPassword(newPassword, { username: session.username });
  if (weak) return res.status(400).json({ error: weak });
  const user = db.prepare('SELECT id, username, password_hash FROM users WHERE id = ?').get(session.userId);
  if (!user || !(await auth.verifyPasswordAsync(currentPassword, user.password_hash))) {
    log(`PASSWORD CHANGE FAILED for "${session.username}" from ${req.clientIp} - wrong current password`);
    const r = throttle.recordFailure(key, 'password_user', { label: session.username, ip: req.clientIp });
    if (r.locked) return refuse(req, res, `password change for "${session.username}"`, r.retryAfter);
    return res.status(400).json({ error: 'current password is wrong' });
  }
  if (newPassword === currentPassword) {
    return res.status(400).json({ error: 'the new password is the same as the current one' });
  }
  throttle.clear(key);
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(await auth.hashPasswordAsync(newPassword), user.id);
  auth.markPasswordOk(user.id);
  auth.destroyUserSessions(user.id);
  const newToken = auth.createSession(user.id);
  auth.setSessionCookie(req, res, newToken);
  log(`PASSWORD CHANGED for "${user.username}"; other sessions logged out`);
  res.status(204).end();
}));

// GET /api/auth/me - current logged-in user, or 401 if not logged in
router.get('/me', (req, res) => {
  const session = auth.verifySessionToken(auth.getSessionTokenFromReq(req));
  if (!session) return res.status(401).json({ error: 'not logged in' });
  res.json(describeUser(session));
});

module.exports = router;
