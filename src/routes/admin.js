// Admin-only API (everything here requires is_admin = true).
const express = require('express');
const admin = require('../services/admin');
const payouts = require('../services/payouts');
const paystack = require('../services/paystack');
const { requireAdmin } = require('../middleware/auth');
const { asyncRoute } = require('../middleware/security');

const router = express.Router();
router.use(requireAdmin);

function handle(fn) {
  return asyncRoute(async (req, res, next) => {
    try { await fn(req, res); } catch (err) {
      if (err instanceof admin.AdminError || err instanceof payouts.PayoutError) {
        return res.status(err.status).json({ error: err.message });
      }
      if (err instanceof paystack.PaystackError) return res.status(502).json({ error: `Paystack: ${err.message}` });
      next(err);
    }
  });
}
const id = (req) => String(req.params.id).replace(/\D/g, '');

router.get('/summary', handle(async (req, res) => {
  const days = req.query.days ? Number(req.query.days) : null;
  res.json(await admin.summary(Number.isFinite(days) && days > 0 ? Math.min(days, 3650) : null));
}));

router.get('/withdrawals', handle(async (req, res) => {
  const allowed = ['open', 'pending', 'processing', 'paid', 'failed', 'rejected'];
  const status = allowed.includes(req.query.status) ? req.query.status : 'open';
  res.json({ withdrawals: await admin.listWithdrawals(status) });
}));
router.post('/withdrawals/:id/approve', handle(async (req, res) => {
  res.json(await payouts.approveWithdrawal(req.user.id, id(req)));
}));
router.post('/withdrawals/:id/reject', handle(async (req, res) => {
  res.json(await payouts.rejectWithdrawal(req.user.id, id(req), (req.body || {}).reason));
}));
router.post('/withdrawals/:id/refresh', handle(async (req, res) => {
  res.json(await payouts.refreshWithdrawal(req.user.id, id(req)));
}));

router.get('/users', handle(async (req, res) => {
  res.json({ users: await admin.listUsers(req.query.q) });
}));
router.post('/users/:id/status', handle(async (req, res) => {
  res.json(await admin.setUserStatus(req.user.id, id(req), (req.body || {}).status));
}));
router.post('/users/:id/adjust', handle(async (req, res) => {
  const { amountKobo, note } = req.body || {};
  res.json(await admin.adjustBalance(req.user.id, id(req), amountKobo, note));
}));

router.get('/settings', handle(async (req, res) => {
  res.json({ settings: await admin.getSettings() });
}));
router.post('/settings', handle(async (req, res) => {
  const { key, value } = req.body || {};
  res.json(await admin.setSetting(req.user.id, key, value));
}));
router.post('/networks/:slug', handle(async (req, res) => {
  res.json(await admin.setNetworkEnabled(req.user.id, req.params.slug, (req.body || {}).enabled));
}));

router.get('/postbacks', handle(async (req, res) => {
  res.json({ postbacks: await admin.recentPostbacks(req.query.limit) });
}));
router.get('/actions', handle(async (req, res) => {
  res.json({ actions: await admin.recentActions(req.query.limit) });
}));

module.exports = router;
