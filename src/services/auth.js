// =====================================================================
// Accounts: signup, login, sessions, email verification, password reset.
// Routes call these functions. Errors meant for the user are AuthError
// (with an HTTP status); anything else is a real bug.
// =====================================================================
const crypto = require('crypto');
const net = require('net');
const db = require('../db');
const {
  hashPassword, verifyPassword, getDummyHash, checkPasswordRules, randomToken, hashToken,
} = require('./passwords');

const SESSION_DAYS = 30;

class AuthError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

// ---------- small helpers ----------
function normalizeEmail(email) {
  const e = String(email || '').trim().toLowerCase();
  if (e.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e)) return null;
  return e;
}
// The browser sends a random ID it keeps in localStorage. We store only its hash.
function deviceHashFrom(deviceId) {
  const d = String(deviceId || '');
  return /^[A-Za-z0-9-]{16,64}$/.test(d) ? hashToken(`device:${d}`) : null;
}
const cleanIp = (ip) => (net.isIP(String(ip || '')) ? String(ip) : null);

// Referral codes avoid look-alike characters (0/O, 1/I/L).
function newReferralCode() {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(7);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}

async function rememberDevice(client, userId, deviceHash, ip) {
  if (!deviceHash) return;
  await client.query(
    `INSERT INTO user_devices (user_id, device_hash, first_ip, last_ip)
     VALUES ($1, $2, $3, $3)
     ON CONFLICT (user_id, device_hash)
     DO UPDATE SET last_ip = EXCLUDED.last_ip, last_seen = now()`,
    [userId, deviceHash, cleanIp(ip)]
  );
}

async function createSession(client, userId, ip, userAgent) {
  const token = randomToken();
  await client.query(
    `INSERT INTO sessions (token_hash, user_id, ip, user_agent, expires_at)
     VALUES ($1, $2, $3, $4, now() + make_interval(days => $5))`,
    [hashToken(token), userId, cleanIp(ip), String(userAgent || '').slice(0, 300), SESSION_DAYS]
  );
  return token;
}

// One-time link token. Older unused tokens of the same kind stop working.
async function createAuthToken(client, userId, purpose, minutes) {
  const token = randomToken();
  await client.query(
    `UPDATE auth_tokens SET used_at = now()
      WHERE user_id = $1 AND purpose = $2 AND used_at IS NULL`,
    [userId, purpose]
  );
  await client.query(
    `INSERT INTO auth_tokens (user_id, purpose, token_hash, expires_at)
     VALUES ($1, $2, $3, now() + make_interval(mins => $4))`,
    [userId, purpose, hashToken(token), minutes]
  );
  return token;
}

// Marks a link token as used and returns its user_id (or null if invalid/expired).
async function consumeAuthToken(client, token, purpose) {
  const { rows } = await client.query(
    `UPDATE auth_tokens SET used_at = now()
      WHERE token_hash = $1 AND purpose = $2 AND used_at IS NULL AND expires_at > now()
      RETURNING user_id`,
    [hashToken(token), purpose]
  );
  return rows[0] ? rows[0].user_id : null;
}

// ---------- signup ----------
async function signup({ email, password, referralCode, deviceId, ip, userAgent }) {
  const cleanEmail = normalizeEmail(email);
  if (!cleanEmail) throw new AuthError(400, 'Please enter a valid email address.');
  const pwProblem = checkPasswordRules(password);
  if (pwProblem) throw new AuthError(400, pwProblem);
  const deviceHash = deviceHashFrom(deviceId);
  if (!deviceHash) throw new AuthError(400, 'Please refresh the page and try again.');

  // Rule: one account per device.
  const taken = await db.query('SELECT 1 FROM user_devices WHERE device_hash = $1 LIMIT 1', [deviceHash]);
  if (taken.rows[0]) {
    throw new AuthError(409, 'An account already exists on this device. Please log in instead.');
  }

  const passwordHash = await hashPassword(password);

  return db.withTransaction(async (client) => {
    // Referral: only if the code exists AND the referrer isn't on this same device.
    let referredBy = null;
    const code = String(referralCode || '').trim().toUpperCase();
    if (code) {
      const ref = await client.query(
        `SELECT u.id FROM users u
          WHERE u.referral_code = $1 AND u.status = 'active'
            AND NOT EXISTS (SELECT 1 FROM user_devices d WHERE d.user_id = u.id AND d.device_hash = $2)`,
        [code, deviceHash]
      );
      referredBy = ref.rows[0] ? ref.rows[0].id : null;
    }

    let user = null;
    for (let attempt = 0; attempt < 5 && !user; attempt++) {
      const ins = await client.query(
        `INSERT INTO users (email, password_hash, referral_code, referred_by, signup_ip)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT DO NOTHING
         RETURNING id, email, referral_code`,
        [cleanEmail, passwordHash, newReferralCode(), referredBy, cleanIp(ip)]
      );
      if (ins.rows[0]) { user = ins.rows[0]; break; }
      const exists = await client.query('SELECT 1 FROM users WHERE email = $1', [cleanEmail]);
      if (exists.rows[0]) throw new AuthError(409, 'An account with this email already exists. Please log in.');
      // otherwise the random referral code clashed: loop and try another
    }
    if (!user) throw new Error('Could not create a unique referral code');

    await rememberDevice(client, user.id, deviceHash, ip);
    const sessionToken = await createSession(client, user.id, ip, userAgent);
    const verifyToken = await createAuthToken(client, user.id, 'verify_email', 24 * 60);
    return { user, sessionToken, verifyToken, referred: referredBy !== null };
  });
}

// ---------- login ----------
async function login({ email, password, deviceId, ip, userAgent }) {
  const cleanEmail = normalizeEmail(email);
  const wrong = new AuthError(401, 'Email or password is incorrect.');
  const { rows } = cleanEmail
    ? await db.query('SELECT id, password_hash, status FROM users WHERE email = $1', [cleanEmail])
    : { rows: [] };
  const user = rows[0];

  const ok = await verifyPassword(String(password || ''), user ? user.password_hash : await getDummyHash());
  if (!user || !ok) throw wrong;
  if (user.status !== 'active') {
    throw new AuthError(403, 'This account has been suspended. Contact support.');
  }

  return db.withTransaction(async (client) => {
    await rememberDevice(client, user.id, deviceHashFrom(deviceId), ip);
    const sessionToken = await createSession(client, user.id, ip, userAgent);
    return { userId: user.id, sessionToken };
  });
}

// ---------- sessions ----------
async function getUserBySession(token) {
  if (!token) return null;
  const { rows } = await db.query(
    `SELECT u.id, u.email, u.email_verified_at, u.phone, u.phone_verified_at,
            u.status, u.is_admin, u.referral_code, u.created_at
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1 AND s.expires_at > now() AND u.status = 'active'`,
    [hashToken(token)]
  );
  return rows[0] || null;
}

async function logout(token) {
  if (token) await db.query('DELETE FROM sessions WHERE token_hash = $1', [hashToken(token)]);
}

// ---------- email verification ----------
async function verifyEmail(token) {
  return db.withTransaction(async (client) => {
    const userId = await consumeAuthToken(client, token, 'verify_email');
    if (!userId) return false;
    await client.query(
      'UPDATE users SET email_verified_at = COALESCE(email_verified_at, now()) WHERE id = $1',
      [userId]
    );
    return true;
  });
}

async function newVerifyToken(userId) {
  return db.withTransaction((client) => createAuthToken(client, userId, 'verify_email', 24 * 60));
}

// ---------- password reset ----------
// Returns a token if the account exists, otherwise null. The route always
// shows the same message, so nobody can test which emails are registered.
async function requestPasswordReset(email) {
  const cleanEmail = normalizeEmail(email);
  if (!cleanEmail) return null;
  const { rows } = await db.query(
    "SELECT id FROM users WHERE email = $1 AND status = 'active'", [cleanEmail]
  );
  if (!rows[0]) return null;
  const token = await db.withTransaction((client) => createAuthToken(client, rows[0].id, 'reset_password', 60));
  return { email: cleanEmail, token };
}

async function resetPassword(token, newPassword) {
  const pwProblem = checkPasswordRules(newPassword);
  if (pwProblem) throw new AuthError(400, pwProblem);
  const passwordHash = await hashPassword(newPassword);
  return db.withTransaction(async (client) => {
    const userId = await consumeAuthToken(client, token, 'reset_password');
    if (!userId) throw new AuthError(400, 'This reset link is invalid or has expired. Please request a new one.');
    await client.query('UPDATE users SET password_hash = $1 WHERE id = $2', [passwordHash, userId]);
    // Log out every device, in case someone else knew the old password.
    await client.query('DELETE FROM sessions WHERE user_id = $1', [userId]);
    return true;
  });
}

module.exports = {
  AuthError, normalizeEmail, signup, login, getUserBySession, logout,
  verifyEmail, newVerifyToken, requestPasswordReset, resetPassword, SESSION_DAYS,
};
