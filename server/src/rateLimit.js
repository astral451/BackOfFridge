// A coarse per-address cap on API requests, in memory. The login timer
// (throttle.js) handles guessing; this just stops one address hammering the
// server. The default is far above normal use: a phone with a few pages
// open makes a handful of requests a minute.

const LIMIT = Number(process.env.API_RATE_LIMIT_PER_MIN) || 600;
const WINDOW_MS = 60 * 1000;

function middleware() {
  const counts = new Map(); // ip -> { n, resetAt }
  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [ip, c] of counts) if (c.resetAt <= now) counts.delete(ip);
  }, WINDOW_MS);
  sweep.unref();

  return (req, res, next) => {
    const now = Date.now();
    let c = counts.get(req.clientIp);
    if (!c || c.resetAt <= now) {
      c = { n: 0, resetAt: now + WINDOW_MS };
      counts.set(req.clientIp, c);
    }
    c.n += 1;
    if (c.n > LIMIT) {
      res.set('Retry-After', String(Math.ceil((c.resetAt - now) / 1000)));
      return res.status(429).json({ error: 'Too many requests. Please slow down for a moment.' });
    }
    next();
  };
}

module.exports = { middleware };
