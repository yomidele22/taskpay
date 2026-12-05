// Checks signup, login, sessions, email verification and password reset.
// Password tests need no database; the rest use DATABASE_URL_TEST (see README).
const test = require('node:test');
const assert = require('node:assert');
const { hashPassword, verifyPassword, checkPasswordRules } = require('../src/services/passwords');

test('passwords: correct one matches, wrong one does not, never stored plainly', async () => {
  const h = await hashPassword('Lagos2026!');
  assert.ok(h.startsWith('scrypt$') && !h.includes('Lagos2026'));
  assert.strictEqual(await verifyPassword('Lagos2026!', h), true);
  assert.strictEqual(await verifyPassword('lagos2026!', h), false);
  assert.notStrictEqual(h, await hashPassword('Lagos2026!')); // random salt each time
  assert.strictEqual(await verifyPassword('x', 'garbage'), false);
});

test('passwords: length rules', () => {
  assert.ok(checkPasswordRules('short'));
  assert.strictEqual(checkPasswordRules('longenough'), null);
  assert.ok(checkPasswordRules('x'.repeat(129)));
});

const TEST_URL = process.env.DATABASE_URL_TEST;
const skip = !TEST_URL && 'DATABASE_URL_TEST not set: skipping database tests';
if (TEST_URL) { process.env.DATABASE_URL = TEST_URL; process.env.NODE_ENV = 'test'; }

test.describe('accounts (database)', { skip }, () => {
  let db, auth, rateLimit;
  const rnd = () => Math.random().toString(36).slice(2, 10);
  const device = () => `dev-${rnd()}-${rnd()}-${rnd()}`;
  const newEmail = () => `auth-${rnd()}@example.com`;
  const signup = (o = {}) => auth.signup({
    email: newEmail(), password: 'goodpassword', deviceId: device(), ip: '102.89.1.1', userAgent: 'test', ...o,
  });

  test.before(() => {
    db = require('../src/db');
    auth = require('../src/services/auth');
    rateLimit = require('../src/services/rateLimit');
  });
  test.after(async () => { await db?.pool.end(); });

  test('signup creates a logged-in user with a referral code', async () => {
    const email = newEmail();
    const r = await signup({ email: `  ${email.toUpperCase()} ` });
    assert.strictEqual(r.user.email, email);                 // trimmed + lowercase
    assert.match(r.user.referral_code, /^[A-Z2-9]{7}$/);
    const me = await auth.getUserBySession(r.sessionToken);
    assert.strictEqual(me.email, email);
    assert.strictEqual(me.email_verified_at, null);
    const row = await db.query('SELECT password_hash FROM users WHERE id = $1', [r.user.id]);
    assert.ok(row.rows[0].password_hash.startsWith('scrypt$'));
  });

  test('signup rejects bad input, duplicate email, and a second account on one device', async () => {
    await assert.rejects(signup({ email: 'not-an-email' }), { status: 400 });
    await assert.rejects(signup({ password: 'short' }), { status: 400 });
    await assert.rejects(signup({ deviceId: '' }), { status: 400 });
    const email = newEmail();
    await signup({ email });
    await assert.rejects(signup({ email }), { status: 409, message: /already exists/ });
    const d = device();
    await signup({ deviceId: d });
    await assert.rejects(signup({ deviceId: d }), { status: 409, message: /this device/ });
  });

  test('referral code links the friend, but not from the referrer\'s own device', async () => {
    const referrer = await signup();
    const friend = await signup({ referralCode: referrer.user.referral_code.toLowerCase() });
    assert.strictEqual(friend.referred, true);
    const f = await db.query('SELECT referred_by FROM users WHERE id = $1', [friend.user.id]);
    assert.strictEqual(String(f.rows[0].referred_by), String(referrer.user.id));

    // Same person, same phone: log in as referrer on device X, then try a new account from X.
    const d = device();
    await auth.login({ email: referrer.user.email, password: 'goodpassword', deviceId: d, ip: '1.1.1.1' });
    // Device X is now taken, so signup is blocked outright:
    await assert.rejects(signup({ deviceId: d, referralCode: referrer.user.referral_code }), { status: 409 });

    const nobody = await signup({ referralCode: 'NOSUCH1' });
    assert.strictEqual(nobody.referred, false);
  });

  test('login: right password works, wrong password and unknown email give the SAME error', async () => {
    const email = newEmail();
    await signup({ email });
    const ok = await auth.login({ email, password: 'goodpassword', deviceId: device() });
    assert.ok(await auth.getUserBySession(ok.sessionToken));
    const e1 = await auth.login({ email, password: 'wrongpassword' }).catch((e) => e);
    const e2 = await auth.login({ email: newEmail(), password: 'goodpassword' }).catch((e) => e);
    assert.strictEqual(e1.status, 401);
    assert.strictEqual(e1.message, e2.message);
  });

  test('banned users cannot log in and their sessions stop working', async () => {
    const r = await signup();
    await db.query("UPDATE users SET status = 'banned' WHERE id = $1", [r.user.id]);
    await assert.rejects(auth.login({ email: r.user.email, password: 'goodpassword' }), { status: 403 });
    assert.strictEqual(await auth.getUserBySession(r.sessionToken), null);
  });

  test('logout ends the session; fake tokens never work', async () => {
    const r = await signup();
    await auth.logout(r.sessionToken);
    assert.strictEqual(await auth.getUserBySession(r.sessionToken), null);
    assert.strictEqual(await auth.getUserBySession('made-up-token'), null);
  });

  test('email verification link works once; a newer link replaces the old one', async () => {
    const r = await signup();
    const newer = await auth.newVerifyToken(r.user.id);
    assert.strictEqual(await auth.verifyEmail(r.verifyToken), false); // old link replaced
    assert.strictEqual(await auth.verifyEmail(newer), true);
    assert.strictEqual(await auth.verifyEmail(newer), false);         // can't reuse
    const me = await auth.getUserBySession(r.sessionToken);
    assert.ok(me.email_verified_at);
  });

  test('password reset: changes password, logs out everywhere, link is single-use', async () => {
    const r = await signup();
    assert.strictEqual(await auth.requestPasswordReset(newEmail()), null); // unknown email: nothing
    const { token } = await auth.requestPasswordReset(r.user.email);
    await assert.rejects(auth.resetPassword(token, 'short'), { status: 400 });
    await auth.resetPassword(token, 'brandnewpassword');
    assert.strictEqual(await auth.getUserBySession(r.sessionToken), null); // old session gone
    await assert.rejects(auth.resetPassword(token, 'anotherpassword'), { status: 400 });
    await assert.rejects(auth.login({ email: r.user.email, password: 'goodpassword' }), { status: 401 });
    assert.ok(await auth.login({ email: r.user.email, password: 'brandnewpassword' }));
  });

  test('rate limit allows N attempts then blocks', async () => {
    const bucket = `test:${rnd()}`;
    for (let i = 0; i < 3; i++) assert.strictEqual(await rateLimit.allow(bucket, 3, 60), true);
    assert.strictEqual(await rateLimit.allow(bucket, 3, 60), false);
  });
});
