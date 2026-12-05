// Login cookie helpers and "must be logged in" checks.
const { getUserBySession, SESSION_DAYS } = require('../services/auth');

const COOKIE = 'tp_session';

function readCookie(req, name) {
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > -1 && part.slice(0, i).trim() === name) {
      try { return decodeURIComponent(part.slice(i + 1).trim()); } catch { return null; }
    }
  }
  return null;
}

// HttpOnly: page JavaScript can't read it (protects against stolen cookies).
// Secure: only sent over HTTPS (on Vercel). SameSite=Lax: other sites can't use it.
function setSessionCookie(req, res, token) {
  res.cookie(COOKIE, token, {
    httpOnly: true, secure: req.secure, sameSite: 'lax', path: '/',
    maxAge: SESSION_DAYS * 24 * 60 * 60 * 1000,
  });
}
function clearSessionCookie(req, res) {
  res.clearCookie(COOKIE, { httpOnly: true, secure: req.secure, sameSite: 'lax', path: '/' });
}
const sessionToken = (req) => readCookie(req, COOKIE);

// Adds req.user if logged in; otherwise answers 401.
async function requireUser(req, res, next) {
  try {
    const user = await getUserBySession(sessionToken(req));
    if (!user) return res.status(401).json({ error: 'Please log in.' });
    req.user = user;
    next();
  } catch (err) { next(err); }
}

async function requireAdmin(req, res, next) {
  await requireUser(req, res, () => {
    if (!req.user.is_admin) return res.status(403).json({ error: 'Admins only.' });
    next();
  });
}

module.exports = { setSessionCookie, clearSessionCookie, sessionToken, requireUser, requireAdmin };
