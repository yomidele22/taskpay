// URL: /postback/:network  e.g. /postback/cpx  (GET or POST)
const express = require('express');
const { handlePostback } = require('../services/postback');

const router = express.Router();

router.all('/:slug', async (req, res) => {
  const query = { ...req.query, ...(req.body && typeof req.body === 'object' ? req.body : {}) };
  const result = await handlePostback({ slug: req.params.slug, query, ip: req.ip, method: req.method });
  res.status(result.status).type('text/plain').send(result.body);
});

module.exports = router;
