// =====================================================================
// Builds each network's offerwall link for a user.
//   CPX Research: CPX_APP_ID + CPX_SECURE_HASH
//   AdGate Media: ADGATE_WALL_CODE
// A network with missing settings shows as "coming soon".
// =====================================================================
const db = require('../db');
const { md5 } = require('../networks/util');

const WALLS = [
  {
    slug: 'cpx', name: 'Surveys', by: 'CPX Research',
    blurb: 'Answer short surveys about products and opinions.',
    url(userId) {
      const appId = process.env.CPX_APP_ID;
      const secret = process.env.CPX_SECURE_HASH;
      if (!appId || !secret) return null;
      const q = new URLSearchParams({
        app_id: appId,
        ext_user_id: String(userId),
        secure_hash: md5(`${userId}-${secret}`),
      });
      return `https://offers.cpx-research.com/index.php?${q}`;
    },
  },
  {
    slug: 'adgate', name: 'Offers & apps', by: 'AdGate Media',
    blurb: 'Install apps, play games and complete sign-ups.',
    url(userId) {
      const code = process.env.ADGATE_WALL_CODE;
      if (!code) return null;
      return `https://wall.adgaterewards.com/${encodeURIComponent(code)}/${encodeURIComponent(String(userId))}`;
    },
  },
];

async function listForUser(userId) {
  const { rows } = await db.query('SELECT slug, enabled FROM networks');
  const enabled = Object.fromEntries(rows.map((r) => [r.slug, r.enabled]));
  return WALLS
    .filter((w) => enabled[w.slug] !== false)
    .map((w) => {
      const url = w.url(userId);
      return { slug: w.slug, name: w.name, by: w.by, blurb: w.blurb, ready: Boolean(url), url };
    });
}

module.exports = { listForUser, WALLS };
