// User money pages: offerwalls, bank account, withdrawals.
//   GET  /api/offerwalls
//   GET  /api/banks
//   GET  /api/bank-account          POST /api/bank-account/lookup   POST /api/bank-account
//   GET  /api/withdrawals           POST /api/withdrawals
const express = require('express');
const db = require('../db');
const ledger = require('../services/ledger');
const payouts = require('../services/payouts');
const paystack = require('../services/paystack');
const offerwalls = require('../services/offerwalls');
const rateLimit = require('../services/rateLimit');
const vpn = require('../services/vpn');
const { formatNaira } = require('../services/money');
const { requireUser } = require('../middleware/auth');
const { asyncRoute } = require('../middleware/security');

const router = express.Router();
router.use(requireUser);

const tooMany = (res) => res.status(429).json({ error: 'Too many attempts. Please wait a while and try again.' });

function handle(fn) {
  return asyncRoute(async (req, res, next) => {
    try { await fn(req, res); } catch (err) {
      if (err instanceof payouts.PayoutError) return res.status(err.status).json({ error: err.message });
      if (err instanceof paystack.PaystackError) {
        console.error('Paystack:', err.message);
        return res.status(502).json({ error: 'Our payment partner is not responding. Please try again shortly.' });
      }
      next(err);
    }
  });
}

router.get('/offerwalls', handle(async (req, res) => {
  res.json({ walls: await offerwalls.listForUser(req.user.id) });
}));

router.get('/banks', handle(async (req, res) => {
  res.json({ banks: await paystack.listBanks() });
}));

router.get('/bank-account', handle(async (req, res) => {
  res.json({ bankAccount: await payouts.getBankAccount(req.user.id) });
}));

// Shows the account name before saving, so the user can confirm it's theirs.
router.post('/bank-account/lookup', handle(async (req, res) => {
  if (!(await rateLimit.allow(`banklookup:user:${req.user.id}`, 10, 3600))) return tooMany(res);
  const { bankCode, accountNumber } = req.body || {};
  res.json(await payouts.lookupAccount(bankCode, accountNumber));
}));

router.post('/bank-account', handle(async (req, res) => {
  if (!(await rateLimit.allow(`banksave:user:${req.user.id}`, 5, 3600))) return tooMany(res);
  const { bankCode, accountNumber } = req.body || {};
  res.json({ bankAccount: await payouts.saveBankAccount(req.user.id, bankCode, accountNumber) });
}));

router.get('/withdrawals', handle(async (req, res) => {
  const bal = await ledger.getBalance(db.pool, req.user.id);
  const settings = await ledger.getSettings(db.pool);
  const list = await payouts.listUserWithdrawals(req.user.id);
  res.json({
    availableKobo: String(bal.available > 0n ? bal.available : 0n),
    available: formatNaira(bal.available > 0n ? bal.available : 0n),
    pending: formatNaira(bal.pending),
    minKobo: settings.min_withdrawal_kobo,
    min: formatNaira(settings.min_withdrawal_kobo || 0),
    enabled: settings.withdrawals_enabled !== 'false',
    withdrawals: list.map((w) => ({
      id: w.id, amount: formatNaira(w.amount_kobo), status: w.status,
      note: ['rejected', 'failed'].includes(w.status) ? w.failure_reason : null,
      bank: `${w.bank_name} ••••${String(w.account_number).slice(-4)}`,
      createdAt: w.created_at, paidAt: w.paid_at,
    })),
  });
}));

router.post('/withdrawals', handle(async (req, res) => {
  if (!(await rateLimit.allow(`withdraw:user:${req.user.id}`, 10, 3600))) return tooMany(res);
  const check = await vpn.checkIp(req.ip);
  if (check.blocked) {
    return res.status(403).json({ error: 'Please turn off your VPN or proxy, then try again.' });
  }
  const w = await payouts.requestWithdrawal(req.user.id, (req.body || {}).amountKobo);
  res.status(201).json({ ok: true, withdrawal: { id: w.id, status: w.status, amount: formatNaira(w.amount_kobo) } });
}));

module.exports = router;
