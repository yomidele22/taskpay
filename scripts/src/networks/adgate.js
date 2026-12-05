// =====================================================================
// AdGate Media (offers: app installs, sign-ups, games)
//
// Postback URL to paste in AdGate dashboard -> Postbacks:
//   https://YOUR-SITE/postback/adgate?key=YOUR_ADGATE_POSTBACK_KEY&state={state}&conversion_id={conversion_id}&user_id={s1}&amount_usd={payout}&offer_name={offer_name}&ip={session_ip}
//
// AdGate does not sign postbacks, so we protect this URL two ways:
//   1. a long secret `key` only you and AdGate know
//   2. only AdGate's server IPs are accepted (ADGATE_ALLOWED_IPS)
// {state}: approved = credit, rejected = reversal, pending = ignore for now.
// =====================================================================
const config = require('../config');
const { parseUsdToMicros } = require('../services/money');
const { safeEqual, parseUserId, cleanIp, plainIp, PostbackError } = require('./util');

module.exports = {
  slug: 'adgate',

  verify(query, requestIp) {
    const { postbackKey, allowedIps } = config.networks.adgate;
    if (!postbackKey || !safeEqual(postbackKey, query.key)) return false;
    if (allowedIps.length > 0 && !allowedIps.includes(plainIp(requestIp))) return false;
    return true;
  },

  parse(query) {
    const state = String(query.state || '').toLowerCase();
    let action;
    if (state === 'approved') action = 'credit';
    else if (state === 'rejected') action = 'reverse';
    else return { action: 'ignore', reason: `state "${state}"` };

    const userId = parseUserId(query.user_id);
    if (!userId) throw new PostbackError('bad user_id');
    const externalTxnId = String(query.conversion_id || '').trim();
    if (!externalTxnId) throw new PostbackError('missing conversion_id');

    const revenueUsdMicros = parseUsdToMicros(query.amount_usd);
    // Information-only events arrive with payout 0: nothing to credit.
    if (action === 'credit' && revenueUsdMicros === 0n) {
      return { action: 'ignore', reason: 'zero payout' };
    }

    return {
      action,
      externalTxnId,
      userId,
      revenueUsdMicros,
      offerName: query.offer_name ? String(query.offer_name).slice(0, 200) : 'AdGate offer',
      userIp: cleanIp(query.ip),
    };
  },
};
