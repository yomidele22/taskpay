// The TaskPay web app.
// - On your computer: `npm run dev` runs this file and it listens on a port.
// - On Vercel: Vercel imports this file and uses the exported `app`
//   (no app.listen needed, Vercel handles that).
const express = require('express');
const path = require('path');
const config = require('./config');
const db = require('./db');

const app = express();

// Vercel sits in front of our app. This makes req.ip the visitor's real IP.
app.set('trust proxy', 1);

// Paystack webhooks need the raw body, so they come BEFORE the JSON reader.
app.use('/webhooks', require('./routes/webhooks'));

app.use(express.urlencoded({ extended: false, limit: '20kb' }));
app.use(express.json({ limit: '20kb' }));

app.use('/postback', require('./routes/postback'));

// Website API (used by our own pages).
const { apiGuard } = require('./middleware/security');
app.use('/api', apiGuard);
app.use('/api/auth', require('./routes/auth'));
app.use('/api/me', require('./routes/me'));
app.use('/api/admin', require('./routes/admin'));
app.use('/api', require('./routes/wallet'));

// Unknown /api address: answer in JSON, not an HTML page.
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

// Quick check that the app and database are alive: open /health
app.get('/health', async (req, res) => {
  try {
    await db.query('SELECT 1');
    res.json({ ok: true });
  } catch (err) {
    console.error('health check failed:', err.message);
    res.status(500).json({ ok: false, error: 'database unreachable' });
  }
});

// Pages in /public (on Vercel these are served straight from its CDN).
app.use(express.static(path.join(__dirname, '..', 'public')));

// Last safety net: any unexpected error returns a clean 500.
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Something went wrong' });
});

// Only listen on a port when run directly (your computer), not on Vercel.
if (require.main === module) {
  app.listen(config.port, () => {
    console.log(`TaskPay running on http://localhost:${config.port}`);
  });
}

module.exports = app;
