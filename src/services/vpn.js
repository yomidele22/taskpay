// =====================================================================
// VPN / proxy check with proxycheck.io (free plan: 1,000 checks a day).
//
// Settings (.env):
//   PROXYCHECK_API_KEY   your free key (no key = checks are skipped)
//   VPN_CHECK_MODE       block (default) | log | off
//
// If proxycheck is slow or down we ALLOW the user (and log it), so an
// outside service can never lock real users out.
//
// Note: we block VPN, Tor and proxies, but NOT "hosting" IPs, because
// Opera Mini's data-saving mode sends traffic through Opera's servers and
// many Nigerian users rely on it.
// =====================================================================
const net = require('net');

let fetchImpl = (...args) => globalThis.fetch(...args); // tests swap this out
const cache = new Map(); // ip -> { at, result }

function isPrivate(ip) {
  const s = String(ip || '').replace(/^::ffff:/, '');
  return !net.isIP(s) || s === '127.0.0.1' || s === '::1'
    || /^10\./.test(s) || /^192\.168\./.test(s) || /^172\.(1[6-9]|2\d|3[01])\./.test(s)
    || /^f[cd]/i.test(s) || /^fe80:/i.test(s);
}

async function checkIp(ip) {
  const key = process.env.PROXYCHECK_API_KEY;
  const mode = (process.env.VPN_CHECK_MODE || 'block').toLowerCase();
  if (!key || mode === 'off' || isPrivate(ip)) return { blocked: false, flagged: false, skipped: true };

  const clean = String(ip).replace(/^::ffff:/, '');
  const hit = cache.get(clean);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.result;

  let result = { blocked: false, flagged: false };
  try {
    const res = await fetchImpl(`https://proxycheck.io/v3/${encodeURIComponent(clean)}?key=${encodeURIComponent(key)}`,
      { signal: AbortSignal.timeout(2500) });
    const data = await res.json();
    const d = (data[clean] && data[clean].detections) || {};
    const flagged = Boolean(d.vpn || d.tor || d.proxy);
    const why = ['vpn', 'tor', 'proxy'].filter((k) => d[k]).join(',');
    result = { blocked: flagged && mode === 'block', flagged, reason: why || null };
  } catch (err) {
    console.warn('VPN check unavailable, allowing:', err.message);
    return { blocked: false, flagged: false, error: err.message };
  }
  cache.set(clean, { at: Date.now(), result });
  if (cache.size > 5000) cache.clear();
  return result;
}

module.exports = {
  checkIp, isPrivate,
  _setFetch(fn) { fetchImpl = fn; cache.clear(); },
};
