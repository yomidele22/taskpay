// Checks the ledger and the postback endpoint against a REAL database.
// It writes test data, so it only runs against your TEST branch:
// put DATABASE_URL_TEST=... in .env (see README). Without it, it is skipped.
const test = require('node:test');
const assert = require('node:assert');

const TEST_URL = process.env.DATABASE_URL_TEST;
const skip = !TEST_URL && 'DATABASE_URL_TEST not set: skipping database tests';

if (TEST_URL) {
  process.env.NODE_ENV = 'test';
  process.env.DATABASE_URL = TEST_URL;
  process.env.CPX_SECURE_HASH = 'test-cpx-secret';
  process.env.ADGATE_POSTBACK_KEY = 'test-adgate-key-123456';
  process.env.ADGATE_ALLOWED_IPS = '52.42.57.125';
}

test.describe('ledger + postbacks (database)', { skip }, () => {
  let db, ledger, handlePostback, md5, cpxId, fx, bps;
  const FOUR_DAYS = () => new Date(Date.now() + 4 * 86400_000);
  const run = Date.now().toString(36); // unique txn ids per test run

  test.before(async () => {
    db = require('../src/db');
    ledger = require('../src/services/ledger');
    ({ handlePostback } = require('../src/services/postback'));
    ({ md5 } = require('../src/networks/util'));
    const n = await db.query("SELECT id, user_share_bps FROM networks WHERE slug = 'cpx'");
    cpxId = n.rows[0].id; bps = BigInt(n.rows[0].user_share_bps);
    const s = await db.query("SELECT value FROM app_settings WHERE key = 'fx_kobo_per_usd'");
    fx = BigInt(s.rows[0].value);
  });
  test.after(async () => { await db?.pool.end(); });

  async function newUser(referredBy = null) {
    const tag = Math.random().toString(36).slice(2, 10);
    const { rows } = await db.query(
      `INSERT INTO users (email, password_hash, referral_code, referred_by)
       VALUES ($1, 'x', $2, $3) RETURNING id`,
      [`t-${tag}@example.com`, `R${tag}`, referredBy]
    );
    return rows[0].id;
  }
  const share = (usdMicros) => ((usdMicros * fx) / 1_000_000n) * bps / 10_000n;
  const credit = (userId, txn, usd = 1_000_000n) => db.withTransaction((c) =>
    ledger.creditTask(c, { networkId: cpxId, externalTxnId: txn, userId, revenueUsdMicros: usd }));
  const reverse = (userId, txn, usd = 1_000_000n) => db.withTransaction((c) =>
    ledger.reverseTask(c, { networkId: cpxId, externalTxnId: txn, userId, revenueUsdMicros: usd }));
  const balance = (userId, asOf) => ledger.getBalance(db.pool, userId, asOf);

  test('credit goes on hold, becomes available after 3 days', async () => {
    const u = await newUser();
    const r = await credit(u, `${run}-A`);
    assert.strictEqual(r.result, 'credited');
    assert.strictEqual(r.userKobo, share(1_000_000n));
    const now = await balance(u);
    assert.strictEqual(now.available, 0n);
    assert.strictEqual(now.pending, share(1_000_000n));
    const later = await balance(u, FOUR_DAYS());
    assert.strictEqual(later.available, share(1_000_000n));
  });

  test('same transaction twice is credited only once', async () => {
    const u = await newUser();
    await credit(u, `${run}-B`);
    assert.strictEqual((await credit(u, `${run}-B`)).result, 'duplicate');
    assert.strictEqual((await balance(u)).total, share(1_000_000n));
  });

  test('two identical postbacks at the SAME moment are credited once', async () => {
    const u = await newUser();
    const results = await Promise.all([credit(u, `${run}-C`), credit(u, `${run}-C`), credit(u, `${run}-C`)]);
    assert.deepStrictEqual(results.map((r) => r.result).sort(), ['credited', 'duplicate', 'duplicate']);
    assert.strictEqual((await balance(u)).total, share(1_000_000n));
  });

  test('reversal while on hold cancels it; available never goes negative', async () => {
    const u = await newUser();
    await credit(u, `${run}-D`);
    assert.strictEqual((await reverse(u, `${run}-D`)).result, 'reversed');
    assert.strictEqual((await reverse(u, `${run}-D`)).result, 'duplicate_reversal');
    const b = await balance(u);
    assert.deepStrictEqual([b.available, b.pending], [0n, 0n]);
    assert.strictEqual((await balance(u, FOUR_DAYS())).available, 0n);
  });

  test('reversal arriving BEFORE the credit blocks the late credit', async () => {
    const u = await newUser();
    assert.strictEqual((await reverse(u, `${run}-E`)).result, 'reversed_before_credit');
    assert.strictEqual((await credit(u, `${run}-E`)).result, 'already_reversed');
    assert.strictEqual((await balance(u, FOUR_DAYS())).total, 0n);
  });

  test('reversal after the hold ended takes money from available now', async () => {
    const u = await newUser();
    const { networkTxnId } = await credit(u, `${run}-F`);
    // Pretend 4 days passed: add an "old" reward the way the hold would leave it.
    // (We can't edit ledger rows, so we use a separate matured transaction.)
    const old = await db.query(
      `INSERT INTO network_transactions (network_id, external_txn_id, user_id, revenue_usd_micros,
         fx_kobo_per_usd, gross_kobo, user_kobo) VALUES ($1,$2,$3,1000000,$4,0,500) RETURNING id`,
      [cpxId, `${run}-F-old`, u, String(fx)]
    );
    await db.query(
      `INSERT INTO ledger_entries (user_id, amount_kobo, entry_type, available_at, network_txn_id)
       VALUES ($1, 500, 'task_reward', now() - interval '1 day', $2)`, [u, old.rows[0].id]);
    assert.strictEqual((await balance(u)).available, 500n);
    await reverse(u, `${run}-F-old`);
    assert.strictEqual((await balance(u)).available, 0n);
    assert.ok(networkTxnId);
  });

  test('referrer gets a small bonus, and loses it on reversal', async () => {
    const referrer = await newUser();
    const friend = await newUser(referrer);
    const r = await credit(friend, `${run}-G`);
    const expectedBonus = r.userKobo * 500n / 10_000n; // 5% from app_settings
    assert.strictEqual(r.referralBonusKobo, expectedBonus);
    assert.strictEqual((await balance(referrer)).pending, expectedBonus);
    await reverse(friend, `${run}-G`);
    assert.strictEqual((await balance(referrer, FOUR_DAYS())).total, 0n);
  });

  test('ledger rows can never be edited', async () => {
    await assert.rejects(db.query('UPDATE ledger_entries SET amount_kobo = 1'), /append-only/);
  });

  test('postback endpoint: bad hash 403, good 200, repeat 200 duplicate', async () => {
    const u = await newUser();
    const txn = `${run}-H`;
    const q = { status: '1', trans_id: txn, user_id: String(u), amount_usd: '0.80' };
    assert.strictEqual((await handlePostback({ slug: 'cpx', query: { ...q, hash: 'nope' } })).status, 403);
    const ok = await handlePostback({ slug: 'cpx', query: { ...q, hash: md5(`${txn}-test-cpx-secret`) } });
    assert.strictEqual(ok.status, 200);
    assert.strictEqual(ok.outcome.result, 'credited');
    const again = await handlePostback({ slug: 'cpx', query: { ...q, hash: md5(`${txn}-test-cpx-secret`) } });
    assert.strictEqual(again.outcome.result, 'duplicate');
    assert.strictEqual((await balance(u)).pending, share(800_000n));
  });

  test('postback endpoint: unknown user and AdGate from wrong IP', async () => {
    const txn = `${run}-I`;
    const r = await handlePostback({ slug: 'cpx', query: {
      status: '1', trans_id: txn, user_id: '999999999', amount_usd: '1', hash: md5(`${txn}-test-cpx-secret`) } });
    assert.strictEqual(r.status, 200); // answered so the network stops retrying
    const log = await db.query('SELECT result FROM postback_log ORDER BY id DESC LIMIT 1');
    assert.strictEqual(log.rows[0].result, 'unknown_user');

    const u = await newUser();
    const ag = { key: 'test-adgate-key-123456', state: 'approved', conversion_id: `${run}-J`, user_id: String(u), amount_usd: '1.20' };
    assert.strictEqual((await handlePostback({ slug: 'adgate', query: ag, ip: '1.2.3.4' })).status, 403);
    const good = await handlePostback({ slug: 'adgate', query: ag, ip: '52.42.57.125' });
    assert.strictEqual(good.outcome.result, 'credited');
  });
});
