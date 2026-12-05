const crypto = require('crypto');
const net = require('net');

const md5 = (text) => crypto.createHash('md5').update(text).digest('hex');

// Compares two secrets without leaking timing info to an attacker.
function safeEqual(a, b) {
  const x = Buffer.from(String(a ?? ''));
  const y = Buffer.from(String(b ?? ''));
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
}

// Our user IDs are positive whole numbers.
function parseUserId(value) {
  const s = String(value ?? '').trim();
  return /^[1-9]\d{0,17}$/.test(s) ? s : null;
}

// Returns the IP if valid, otherwise null (so bad data never breaks a save).
function cleanIp(value) {
  const s = String(value ?? '').trim();
  return net.isIP(s) ? s : null;
}

// "::ffff:1.2.3.4" -> "1.2.3.4" so it matches a plain IPv4 allow-list.
function plainIp(ip) {
  return String(ip ?? '').replace(/^::ffff:/, '');
}

class PostbackError extends Error {}

module.exports = { md5, safeEqual, parseUserId, cleanIp, plainIp, PostbackError };
