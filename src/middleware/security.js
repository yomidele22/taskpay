// Blocks other websites from submitting actions to our API with the user's
// cookie (an attack called CSRF):
//  1. Changing requests must send JSON (a plain HTML form on another site can't).
//  2. If the browser says where the request came from (Origin), it must be
//     one of OUR addresses.
//
// On Vercel the app may see an internal host name instead of your public
// domain, so "our addresses" = the request host, the forwarded host Vercel
// passes along, BASE_URL, and Vercel's own deployment addresses.

function hostOf(value) {
  if (!value) return null;
  try { return new URL(/^https?:\/\//.test(value) ? value : `https://${value}`).host.toLowerCase(); } catch { return null; }
}

function allowedHosts(req) {
  const hosts = new Set();
  const add = (v) => { const h = hostOf(v); if (h) hosts.add(h); };
  add(req.get('host'));
  String(req.get('x-forwarded-host') || '').split(',').forEach((h) => add(h.trim()));
  add(process.env.BASE_URL);
  add(process.env.VERCEL_URL);
  add(process.env.VERCEL_BRANCH_URL);
  add(process.env.VERCEL_PROJECT_PRODUCTION_URL);
  return hosts;
}

function apiGuard(req, res, next) {
  if (req.method === 'GET' || req.method === 'HEAD') return next();
  if (!req.is('application/json')) {
    return res.status(415).json({ error: 'Requests must be JSON.' });
  }
  const origin = req.get('origin');
  if (origin) {
    const host = hostOf(origin);
    if (!host || !allowedHosts(req).has(host)) {
      console.warn('Blocked request from origin', origin, 'allowed:', [...allowedHosts(req)].join(', '));
      return res.status(403).json({ error: 'Blocked request: please open TaskPay from its main address.' });
    }
  }
  next();
}

// Lets route functions be async without crashing the app on errors.
const asyncRoute = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

module.exports = { apiGuard, asyncRoute, allowedHosts };
