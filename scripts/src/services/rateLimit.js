// Rate limiting stored in the database, so it still works when Vercel runs
// several copies of the app at the same time.
const db = require('../db');

// Records one attempt in `bucket` and returns true if it's still under
// `limit` attempts in the last `windowSeconds`.
async function allow(bucket, limit, windowSeconds) {
  await db.query('INSERT INTO rate_limit_hits (bucket) VALUES ($1)', [bucket]);
  const { rows } = await db.query(
    `SELECT count(*) AS n FROM rate_limit_hits
      WHERE bucket = $1 AND created_at > now() - make_interval(secs => $2)`,
    [bucket, windowSeconds]
  );
  // Now and then, delete old rows so the table stays small.
  if (Math.random() < 0.02) {
    db.query("DELETE FROM rate_limit_hits WHERE created_at < now() - interval '2 days'").catch(() => {});
  }
  return Number(rows[0].n) <= limit;
}

module.exports = { allow };
