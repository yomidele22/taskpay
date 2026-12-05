// GET /api/me: the logged-in user's details and balance.
const express = require('express');
const db = require('../db');
const config = require('../config');
const ledger = require('../services/ledger');
const { formatNaira } = require('../services/money');
const { requireUser } = require('../middleware/auth');
const { asyncRoute } = require('../middleware/security');

const router = express.Router();

router.get('/', requireUser, asyncRoute(async (req, res) => {
  const u = req.user;
  const bal = await ledger.getBalance(db.pool, u.id);
  res.json({
    id: u.id,
    email: u.email,
    emailVerified: Boolean(u.email_verified_at),
    emailVerificationRequired: config.requireEmailVerification,
    phoneVerified: Boolean(u.phone_verified_at),
    referralCode: u.referral_code,
    isAdmin: u.is_admin,
    balance: {
      // kobo as text (exact), plus ready-to-show naira
      availableKobo: String(bal.available),
      pendingKobo: String(bal.pending),
      available: formatNaira(bal.available),
      pending: formatNaira(bal.pending),
    },
  });
}));

module.exports = router;
