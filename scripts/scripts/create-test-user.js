// Creates a test user so you can try postbacks before signup exists.
//   npm run create-test-user
//   npm run create-test-user -- 5      (5 = id of the user who referred them)
const crypto = require('crypto');
const db = require('../src/db');

async function main() {
  const referredBy = process.argv[2] || null;
  const tag = crypto.randomBytes(4).toString('hex');
  const { rows } = await db.query(
    `INSERT INTO users (email, password_hash, referral_code, referred_by)
     VALUES ($1, 'no-login-test-user', $2, $3) RETURNING id, email`,
    [`test-${tag}@example.com`, `T${tag.toUpperCase()}`, referredBy]
  );
  console.log(`Created test user id=${rows[0].id} (${rows[0].email})`);
  await db.pool.end();
}

main().catch((err) => { console.error(err.message); process.exit(1); });
