// Blocks other websites from submitting actions to our API with the user's
// cookie (an attack called CSRF):
//  1. Changing requests must send JSON (a plain HTML form on another site can't).
//  2. If the browser says where the request came from (Origin), it must be us.
function apiGuard(req, res, next) {
  if (req.method === 'GET' || req.method === 'HEAD') return next();
  if (!req.is('application/json')) {
    return res.status(415).json({ error: 'Requests must be JSON.' });
  }
  const origin = req.get('origin');
  if (origin) {
    let host = null;
    try { host = new URL(origin).host; } catch { /* bad origin */ }
    if (host !== req.get('host')) return res.status(403).json({ error: 'Blocked request.' });
  }
  next();
}

// Lets route functions be async without crashing the app on errors.
const asyncRoute = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

module.exports = { apiGuard, asyncRoute };
