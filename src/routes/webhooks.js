// POST /webhooks/paystack: Paystack tells us a transfer succeeded/failed.
// It must read the RAW body (exact bytes) to check the signature, so this
// route is added BEFORE the app's JSON reader in index.js.
const express = require('express');
const paystack = require('../services/paystack');
const payouts = require('../services/payouts');

const router = express.Router();

router.post('/paystack', express.raw({ type: '*/*', limit: '200kb' }), async (req, res) => {
  const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from(typeof req.body === 'string' ? req.body : '');
  if (!paystack.verifyWebhook(raw, req.headers)) {
    console.warn('Paystack webhook: bad signature');
    return res.status(401).send('bad signature');
  }
  let event;
  try { event = JSON.parse(raw.toString('utf8')); } catch { return res.status(400).send('bad json'); }
  try {
    const result = await payouts.handlePaystackEvent(event);
    console.log('Paystack webhook', event.event, event.data && event.data.reference, result.result);
    res.status(200).send('ok');
  } catch (err) {
    console.error('Paystack webhook error:', err);
    res.status(500).send('error'); // Paystack will retry
  }
});

module.exports = router;
