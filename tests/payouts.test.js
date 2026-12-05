// Checks withdrawals, Paystack results, admin tools, VPN check, offerwall links.
// Paystack and proxycheck are FAKED here: no real money or API calls.
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');

process.env.PAYSTACK_SECRET_KEY = 'sk_test_fake_for_tests';
process.env.PAYSTACK_WEBHOOK_SECRET = 'whsec_fake_for_tests';
process.env.CPX_APP_ID = '12345';
process.env.CPX_SECURE_HASH = 'test-cpx-secret';
process.env.ADGATE_WALL_CODE = 'abC12x';

const paystack = require('../src/services/paystack');
const vpn = require('../src/services/vpn');

// ---------- fake Paystack ----------
const fake = { transferStatus: 'pending', transferThrows: false, verify: null, transfers: [] };
const reply = (status, body) => ({ ok: status < 400, status, json: async () => body });
paystack._setFetch(async (url, opts = {}) => {
  const path = url.replace('https://api.paystack.co', '');
  if (path.startsWith('/bank?')) return reply(200, { status: true, data: [{ code: '058', name: 'GTBank', active: true }, { code: '044', name: 'Access Bank', active: true }] });
  if (path.startsWith('/bank/resolve')) {
    const acct = new URL(url).searchParams.get('account_number');
    if (acct === '0000000000') return reply(422, { status: false, message: 'Could not resolve account name' });
    return reply(200, { status: true, data: { account_name: `TEST USER ${acct.slice(-3)}` } });
  }
  if (path === '/transferrecipient') return reply(201, { status: true, data: { recipient_code: `RCP_${crypto.randomBytes(4).toString('hex')}` } });
  if (path === '/transfer') {
    if (fake.transferThrows) throw new Error('socket hang up');
    const body = JSON.parse(opts.body);
    fake.transfers.push(body);
    return reply(200, { status: true, data: { status: fake.transferStatus, transfer_code: `TRF_${body.reference.slice(-6)}` } });
  }
  if (path.startsWith('/transfer/verify/')) {
    if (!fake.verify) return reply(404, { status: false, message: 'Transfer not found' });
    return reply(200, { status: true, data: { status: fake.verify, transfer_code: 'TRF_v' } });
  }
  return reply(404, { status: false, message: 'unknown fake route' });
});

// ---------- pure tests (no database) ----------
test('webhook signature: correct accepted, tampered rejected (both header styles)', () => {
  const body = Buffer.from(JSON.stringify({ event: 'transfer.success', data: { reference: 'tpw_x' } }));
  const legacy = crypto.createHmac('sha512', process.env.PAYSTACK_SECRET_KEY).update(body).digest('hex');
  assert.strictEqual(paystack.verifyWebhook(body, { 'x-paystack-signature': legacy }), true);
  assert.strictEqual(paystack.verifyWebhook(Buffer.from(body.toString().replace('x', 'y')), { 'x-paystack-signature': legacy }), false);
  assert.strictEqual(paystack.verifyWebhook(body, {}), false);
  const t = '1760270400';
  const modern = crypto.createHmac('sha512', process.env.PAYSTACK_WEBHOOK_SECRET).update(`${t}.${body}`).digest('hex');
  assert.strictEqual(paystack.verifyWebhook(body, { 'paystack-signature': `t=${t},v1=whk_ab12:${modern}` }), true);
  assert.strictEqual(paystack.verifyWebhook(body, { 'paystack-signature': `t=999,v1=whk_ab12:${modern}` }), false);
});

test('VPN check: blocks VPN, allows normal, skips private IPs, allows if service is down', async () => {
  process.env.PROXYCHECK_API_KEY = 'fake';
  vpn._setFetch(async (url) => {
    const ip = decodeURIComponent(url.split('/v3/')[1].split('?')[0]);
    if (ip === '9.9.9.9') throw new Error('timeout');
    return { json: async () => ({ status: 'ok', [ip]: { detections: { vpn: ip === '5.5.5.5', proxy: false, tor: false, hosting: ip === '6.6.6.6' } } }) };
  });
  assert.strictEqual((await vpn.checkIp('5.5.5.5')).blocked, true);
  assert.strictEqual((await vpn.checkIp('102.89.1.1')).blocked, false);
  assert.strictEqual((await vpn.checkIp('6.6.6.6')).blocked, false);  // hosting only (e.g. Opera Mini)
  assert.strictEqual((await vpn.checkIp('192.168.1.5')).skipped, true);
  assert.strictEqual((await vpn.checkIp('9.9.9.9')).blocked, false);
  process.env.VPN_CHECK_MODE = 'log';
  vpn._setFetch(async (url) => ({ json: async () => ({ '7.7.7.7': { detections: { vpn: true } } }) }));
  const logged = await vpn.checkIp('7.7.7.7');
  assert.deepStrictEqual([logged.flagged, logged.blocked], [true, false]);
  delete process.env.VPN_CHECK_MODE; delete process.env.PROXYCHECK_API_KEY;
});

// ---------- database tests ----------
const TEST_URL = process.env.DATABASE_URL_TEST;
const skip = !TEST_URL && 'DATABASE_URL_TEST not set: skipping database tests';
if (TEST_URL) { process.env.DATABASE_URL = TEST_URL; process.env.NODE_ENV = 'test'; }

test.describe('withdrawals + admin (database)', { skip }, () => {
  let db, auth, payouts, admin, offerwalls, ledger, adminId;
  const rnd = () => crypto.randomBytes(5).toString('hex');
  let acctCounter = Number(String(Date.now()).slice(-6)) * 1000;
  const newAcct = () => String(1000000000 + (acctCounter++ % 8999999999)).slice(0, 10);

  async function newUser() {
    const r = await auth.signup({ email: `p-${rnd()}@example.com`, password: 'goodpassword', deviceId: `dev-${rnd()}-${rnd()}-${rnd()}` });
    return r.user.id;
  }
  const give = (userId, naira) => admin.adjustBalance(adminId, userId, String(naira * 100), 'test funds');
  const balance = (userId) => ledger.getBalance(db.pool, userId);
  const status = async (id) => (await db.query('SELECT status FROM withdrawals WHERE id = $1', [id])).rows[0].status;

  test.before(async () => {
    db = require('../src/db');
    auth = require('../src/services/auth');
    payouts = require('../src/services/payouts');
    admin = require('../src/services/admin');
    offerwalls = require('../src/services/offerwalls');
    ledger = require('../src/services/ledger');
    adminId = await newUser();
    await db.query('UPDATE users SET is_admin = true WHERE id = $1', [adminId]);
    await db.query("UPDATE app_settings SET value = '100000' WHERE key = 'min_withdrawal_kobo'");
  });
  test.after(async () => { await db?.pool.end(); });

  test('offerwall links include the user and CPX security hash', async () => {
    const walls = await offerwalls.listForUser(42);
    const cpx = walls.find((w) => w.slug === 'cpx');
    const ag = walls.find((w) => w.slug === 'adgate');
    assert.ok(cpx.ready && cpx.url.includes('app_id=12345') && cpx.url.includes('ext_user_id=42'));
    assert.ok(cpx.url.includes(`secure_hash=${crypto.createHash('md5').update('42-test-cpx-secret').digest('hex')}`));
    assert.strictEqual(ag.url, 'https://wall.adgaterewards.com/abC12x/42');
  });

  test('bank account: bad number rejected; one bank account can\'t serve two users', async () => {
    const a = await newUser(); const b = await newUser();
    await assert.rejects(payouts.saveBankAccount(a, '058', '123'), { status: 400 });
    await assert.rejects(payouts.saveBankAccount(a, '058', '0000000000'), { status: 400 });
    await assert.rejects(payouts.saveBankAccount(a, '999', newAcct()), { status: 400 });
    const acct = newAcct();
    const saved = await payouts.saveBankAccount(a, '058', acct);
    assert.strictEqual(saved.account_number, acct);
    assert.match(saved.account_name, /^TEST USER/);
    await assert.rejects(payouts.saveBankAccount(b, '058', acct), { status: 409, message: /another TaskPay account/ });
  });

  test('withdrawal request: checks bank, minimum and balance; money leaves balance at once', async () => {
    const u = await newUser();
    await give(u, 3000);
    await assert.rejects(payouts.requestWithdrawal(u, '150000'), { message: /bank account first/ });
    await payouts.saveBankAccount(u, '044', newAcct());
    await assert.rejects(payouts.requestWithdrawal(u, '50000'), { status: 400, message: /minimum/ });
    await assert.rejects(payouts.requestWithdrawal(u, '400000'), { status: 400, message: /up to ₦3,000.00/ });
    await assert.rejects(payouts.requestWithdrawal(u, '12.5'), { status: 400 });
    const w = await payouts.requestWithdrawal(u, '150000');
    assert.strictEqual(w.status, 'pending');
    assert.strictEqual((await balance(u)).available, 150000n);
    await assert.rejects(payouts.requestWithdrawal(u, '100000'), { status: 409, message: /in progress/ });
  });

  test('DOUBLE-WITHDRAWAL guard: 5 requests at the same instant → exactly one succeeds', async () => {
    const u = await newUser();
    await give(u, 5000);
    await payouts.saveBankAccount(u, '058', newAcct());
    const results = await Promise.allSettled(Array.from({ length: 5 }, () => payouts.requestWithdrawal(u, '400000')));
    assert.strictEqual(results.filter((r) => r.status === 'fulfilled').length, 1);
    assert.strictEqual((await balance(u)).available, 100000n); // ₦5,000 - ₦4,000 = ₦1,000
  });

  test('pending hold money cannot be withdrawn', async () => {
    const u = await newUser();
    await payouts.saveBankAccount(u, '058', newAcct());
    const net = await db.query("SELECT id FROM networks WHERE slug = 'cpx'");
    await db.withTransaction((c) => ledger.creditTask(c, { networkId: net.rows[0].id, externalTxnId: `hold-${rnd()}`, userId: u, revenueUsdMicros: 10_000_000n }));
    assert.ok((await balance(u)).pending > 100000n);
    await assert.rejects(payouts.requestWithdrawal(u, '100000'), { message: /up to ₦0.00/ });
  });

  test('approve → Paystack pending → webhook success → paid (duplicate webhook harmless)', async () => {
    const u = await newUser(); await give(u, 2000); await payouts.saveBankAccount(u, '058', newAcct());
    const w = await payouts.requestWithdrawal(u, '200000');
    fake.transferStatus = 'pending';
    const r = await payouts.approveWithdrawal(adminId, w.id);
    assert.match(r.result, /processing/);
    assert.strictEqual(await status(w.id), 'processing');
    const sent = fake.transfers.at(-1);
    assert.deepStrictEqual([sent.amount, sent.reference, sent.source], [200000, w.reference, 'balance']);
    await assert.rejects(payouts.approveWithdrawal(adminId, w.id), { status: 409 }); // can't approve twice
    const ev = { event: 'transfer.success', data: { reference: w.reference, transfer_code: 'TRF_ok' } };
    assert.strictEqual((await payouts.handlePaystackEvent(ev)).result, 'paid');
    assert.strictEqual((await payouts.handlePaystackEvent(ev)).result, 'unchanged');
    assert.strictEqual(await status(w.id), 'paid');
    assert.strictEqual((await balance(u)).available, 0n);
  });

  test('failed transfer refunds the user exactly once', async () => {
    const u = await newUser(); await give(u, 1500); await payouts.saveBankAccount(u, '058', newAcct());
    const w = await payouts.requestWithdrawal(u, '150000');
    fake.transferStatus = 'pending';
    await payouts.approveWithdrawal(adminId, w.id);
    const ev = { event: 'transfer.failed', data: { reference: w.reference, reason: 'Account closed' } };
    assert.strictEqual((await payouts.handlePaystackEvent(ev)).result, 'failed_refunded');
    assert.strictEqual((await payouts.handlePaystackEvent(ev)).result, 'unchanged');
    assert.strictEqual((await balance(u)).available, 150000n);
  });

  test('reversed AFTER paid also refunds', async () => {
    const u = await newUser(); await give(u, 1000); await payouts.saveBankAccount(u, '058', newAcct());
    const w = await payouts.requestWithdrawal(u, '100000');
    fake.transferStatus = 'success';
    assert.strictEqual((await payouts.approveWithdrawal(adminId, w.id)).result, 'paid');
    await payouts.handlePaystackEvent({ event: 'transfer.reversed', data: { reference: w.reference } });
    assert.strictEqual(await status(w.id), 'failed');
    assert.strictEqual((await balance(u)).available, 100000n);
  });

  test('Paystack unreachable → stays processing; Refresh finds nothing → back to pending → approve again', async () => {
    const u = await newUser(); await give(u, 1000); await payouts.saveBankAccount(u, '058', newAcct());
    const w = await payouts.requestWithdrawal(u, '100000');
    fake.transferThrows = true;
    assert.strictEqual((await payouts.approveWithdrawal(adminId, w.id)).result, 'error');
    fake.transferThrows = false;
    assert.strictEqual(await status(w.id), 'processing');
    assert.strictEqual((await balance(u)).available, 0n); // no refund while unknown
    fake.verify = null;
    assert.strictEqual((await payouts.refreshWithdrawal(adminId, w.id)).result, 'back_to_pending');
    fake.transferStatus = 'success';
    assert.strictEqual((await payouts.approveWithdrawal(adminId, w.id)).result, 'paid');
  });

  test('Refresh picks up a success Paystack already completed', async () => {
    const u = await newUser(); await give(u, 1000); await payouts.saveBankAccount(u, '058', newAcct());
    const w = await payouts.requestWithdrawal(u, '100000');
    fake.transferThrows = true;
    await payouts.approveWithdrawal(adminId, w.id);
    fake.transferThrows = false;
    fake.verify = 'success';
    assert.strictEqual((await payouts.refreshWithdrawal(adminId, w.id)).result, 'paid');
    fake.verify = null;
  });

  test('reject refunds; only pending can be rejected; action is logged', async () => {
    const u = await newUser(); await give(u, 1200); await payouts.saveBankAccount(u, '058', newAcct());
    const w = await payouts.requestWithdrawal(u, '120000');
    assert.strictEqual((await payouts.rejectWithdrawal(adminId, w.id, 'Suspicious activity')).result, 'rejected_refunded');
    await assert.rejects(payouts.rejectWithdrawal(adminId, w.id, 'again'), { status: 409 });
    assert.strictEqual((await balance(u)).available, 120000n);
    const log = await db.query("SELECT action FROM admin_actions WHERE target_id = $1 AND action = 'withdrawal.reject'", [String(w.id)]);
    assert.strictEqual(log.rows.length, 1);
  });

  test('admin off switch pauses withdrawals', async () => {
    const u = await newUser(); await give(u, 1000); await payouts.saveBankAccount(u, '058', newAcct());
    await admin.setSetting(adminId, 'withdrawals_enabled', 'false');
    await assert.rejects(payouts.requestWithdrawal(u, '100000'), { status: 503 });
    await admin.setSetting(adminId, 'withdrawals_enabled', 'true');
    assert.ok(await payouts.requestWithdrawal(u, '100000'));
  });

  test('admin: settings validated, ban logs user out, balance adjust needs a reason', async () => {
    await assert.rejects(admin.setSetting(adminId, 'fx_kobo_per_usd', 'abc'), { status: 400 });
    await assert.rejects(admin.setSetting(adminId, 'not_a_setting', '1'), { status: 400 });
    const u = await newUser();
    await admin.setUserStatus(adminId, u, 'banned');
    const s = await db.query('SELECT count(*) AS n FROM sessions WHERE user_id = $1', [u]);
    assert.strictEqual(Number(s.rows[0].n), 0);
    await assert.rejects(admin.adjustBalance(adminId, u, '500', ''), { status: 400 });
    await assert.rejects(admin.setUserStatus(adminId, adminId, 'banned'), { status: 400 });
  });

  test('admin summary: margin = network earnings − user share − referral bonuses − adjustments', async () => {
    const s = await admin.summary(null);
    const n = (k) => BigInt(k);
    assert.strictEqual(n(s.marginKobo), n(s.networkEarningsKobo) - n(s.userEarningsKobo) - n(s.referralBonusKobo) - n(s.adjustmentsKobo));
    assert.ok(s.networks.length >= 2);
    assert.ok(s.users.total > 0);
  });
});
