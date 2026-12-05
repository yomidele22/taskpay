// =====================================================================
// CPX Research (surveys)
//
// Postback URL to paste in CPX dashboard -> Postback Settings:
//   https://YOUR-SITE/postback/cpx?status={status}&trans_id={trans_id}&user_id={user_id}&amount_usd={amount_usd}&offer_id={offer_id}&ip={ip_click}&hash={secure_hash}
//
// CPX signs each postback with md5(trans_id + "-" + your app secure hash).
// status=1 means completed, status=2 means reversed/cancelled.
// (Double-check the macro names in your CPX dashboard when you set it up.)
// =====================================================================
const config = require('../config');
const { parseUsdToMicros } = require('../services/money');
const { md5, safeEqual, parseUserId, cleanIp, PostbackError } = require('./util');

module.exports = {
  slug: 'cpx',

  verify(query) {
    const secret = config.networks.cpx.secret;
    if (!secret || !query.trans_id) return false;
    const expected = md5(`${query.trans_id}-${secret}`);
    return safeEqual(expected, String(query.hash || '').toLowerCase());
  },

  parse(query) {
    const status = String(query.status || '');
    let action;
    if (status === '1') action = 'credit';
    else if (status === '2') action = 'reverse';
    else return { action: 'ignore', reason: `unknown status "${status}"` };

    const userId = parseUserId(query.user_id);
    if (!userId) throw new PostbackError('bad user_id');
    const externalTxnId = String(query.trans_id || '').trim();
    if (!externalTxnId) throw new PostbackError('missing trans_id');

    return {
      action,
      externalTxnId,
      userId,
      revenueUsdMicros: parseUsdToMicros(query.amount_usd),
      offerName: query.offer_id ? `CPX offer ${query.offer_id}` : 'CPX survey',
      userIp: cleanIp(query.ip),
    };
  },
};
