// URLs under /api/auth: signup, login, logout, verify email, reset password.
const express = require('express');
const config = require('../config');
const auth = require('../services/auth');
const rateLimit = require('../services/rateLimit');
const email = require('../services/email');
const vpn = require('../services/vpn');
const { setSessionCookie, clearSessionCookie, sessionToken, requireUser } = require('../middleware/auth');
const { asyncRoute } = require('../middleware/security');

const router = express.Router();
const tooMany = (res) => res.status(429).json({ error: 'Too many attempts. Please wait a few minutes and try again.' });

// Sends the user's error message, or passes real bugs to the error handler.
function handle(fn) {
  return asyncRoute(async (req, res, next) => {
    try { await fn(req, res); } catch (err) {
      if (err instanceof auth.AuthError) return res.status(err.status).json({ error: err.message });
      next(err);
    }
  });
}

async function sendVerification(req, to, token) {
  const link = `${config.publicUrl(req)}/api/auth/verify-email?token=${encodeURIComponent(token)}`;
  await email.sendEmail({ to, ...email.verifyEmailMessage(link) });
}

// POST /api/auth/signup  { email, password, referralCode, deviceId }
// Many Nigerian mobile users share one IP, so the IP limit is generous.
router.post('/signup', handle(async (req, res) => {
  if (!(await rateLimit.allow(`signup:ip:${req.ip}`, 20, 3600))) return tooMany(res);
  const check = await vpn.checkIp(req.ip);
  if (check.blocked) {
    return res.status(403).json({ error: 'Please turn off your VPN or proxy, then try again.' });
  }
  const { email: e, password, referralCode, deviceId } = req.body || {};
  const result = await auth.signup({
    email: e, password, referralCode, deviceId, ip: req.ip, userAgent: req.get('user-agent'),
  });
  setSessionCookie(req, res, result.sessionToken);
  if (config.requireEmailVerification) {
    await sendVerification(req, result.user.email, result.verifyToken);
  }
  res.status(201).json({ ok: true });
}));

// POST /api/auth/login  { email, password, deviceId }
router.post('/login', handle(async (req, res) => {
  const { email: e, password, deviceId } = req.body || {};
  const cleanEmail = auth.normalizeEmail(e) || 'invalid';
  const okIp = await rateLimit.allow(`login:ip:${req.ip}`, 60, 900);
  const okEmail = await rateLimit.allow(`login:email:${cleanEmail}`, 8, 900);
  if (!okIp || !okEmail) return tooMany(res);
  const result = await auth.login({ email: e, password, deviceId, ip: req.ip, userAgent: req.get('user-agent') });
  setSessionCookie(req, res, result.sessionToken);
  res.json({ ok: true });
}));

// POST /api/auth/logout
router.post('/logout', handle(async (req, res) => {
  await auth.logout(sessionToken(req));
  clearSessionCookie(req, res);
  res.json({ ok: true });
}));

// GET /api/auth/verify-email?token=...  (the link in the email)
router.get('/verify-email', handle(async (req, res) => {
  const ok = await auth.verifyEmail(String(req.query.token || ''));
  res.redirect(ok ? '/dashboard.html?verified=1' : '/login.html?verify=failed');
}));

// POST /api/auth/resend-verification  (logged in)
router.post('/resend-verification', requireUser, handle(async (req, res) => {
  if (req.user.email_verified_at) return res.json({ ok: true, alreadyVerified: true });
  if (!(await rateLimit.allow(`verify:user:${req.user.id}`, 3, 3600))) return tooMany(res);
  const token = await auth.newVerifyToken(req.user.id);
  await sendVerification(req, req.user.email, token);
  res.json({ ok: true });
}));

// POST /api/auth/forgot-password  { email }
router.post('/forgot-password', handle(async (req, res) => {
  const cleanEmail = auth.normalizeEmail((req.body || {}).email) || 'invalid';
  const okIp = await rateLimit.allow(`forgot:ip:${req.ip}`, 20, 3600);
  const okEmail = await rateLimit.allow(`forgot:email:${cleanEmail}`, 3, 3600);
  if (!okIp || !okEmail) return tooMany(res);
  const result = await auth.requestPasswordReset(cleanEmail);
  if (result) {
    const link = `${config.publicUrl(req)}/reset.html?token=${encodeURIComponent(result.token)}`;
    await email.sendEmail({ to: result.email, ...email.resetPasswordMessage(link, result.email) });
  }
  // Same answer either way, so nobody can check which emails have accounts.
  res.json({ ok: true, message: 'If an account exists for that email, we sent a reset link.' });
}));

// POST /api/auth/reset-password  { token, password }
router.post('/reset-password', handle(async (req, res) => {
  if (!(await rateLimit.allow(`reset:ip:${req.ip}`, 20, 3600))) return tooMany(res);
  const { token, password } = req.body || {};
  await auth.resetPassword(String(token || ''), password);
  clearSessionCookie(req, res);
  res.json({ ok: true });
}));

module.exports = router;
