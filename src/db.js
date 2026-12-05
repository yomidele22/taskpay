// Connection to the Postgres database (Supabase).
const { Pool } = require('pg');
const config = require('./config');

// If DATABASE_URL is missing we still start, so /health can explain the problem.
const MISSING_URL = 'DATABASE_URL is missing. Add it to your .env file (or Vercel Environment Variables) and redeploy.';

// Encrypted connection settings.
// Best: set DATABASE_CA_CERT to Supabase's certificate (Supabase dashboard ->
// Database settings -> SSL Configuration -> Download certificate), so we
// check we're really talking to Supabase.
// Without it, the connection is still encrypted but not verified.
function sslSettings() {
  const ca = (process.env.DATABASE_CA_CERT || '').replace(/\\n/g, '\n').trim();
  if (ca) return { ca, rejectUnauthorized: true };
  if (process.env.NODE_ENV !== 'test') {
    console.warn('DATABASE_CA_CERT not set: database connection is encrypted but not verified.');
  }
  return { rejectUnauthorized: false };
}

// Remove ?sslmode=... from the URL, because it would override our SSL settings.
function cleanUrl(url) {
  const u = new URL(url);
  ['sslmode', 'sslcert', 'sslkey', 'sslrootcert'].forEach((k) => u.searchParams.delete(k));
  return u.toString();
}

const isLocal = /@(localhost|127\.0\.0\.1)[:/]/.test(config.databaseUrl || '');

// A "pool" keeps a few connections open and shares them between requests.
// Kept small because Vercel may run several copies of the app at once.
const pool = config.databaseUrl ? new Pool({
  connectionString: cleanUrl(config.databaseUrl),
  ssl: isLocal ? false : sslSettings(),
  max: Number(process.env.DATABASE_POOL_MAX) || 3,
  idleTimeoutMillis: 10_000,
}) : {
  connect: async () => { throw new Error(MISSING_URL); },
  query: async () => { throw new Error(MISSING_URL); },
  end: async () => {},
};

// Runs fn(client) inside a database TRANSACTION:
// either every query inside succeeds, or none of them are saved.
async function withTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

module.exports = {
  pool,
  query: (text, params) => pool.query(text, params),
  withTransaction,
};
