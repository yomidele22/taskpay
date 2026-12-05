// Checks signature checks and postback parsing. Needs no database.
process.env.CPX_SECURE_HASH = 'test-cpx-secret';
process.env.ADGATE_POSTBACK_KEY = 'test-adgate-key-123456';
process.env.ADGATE_ALLOWED_IPS = '52.42.57.125,54.186.70.83';

const test = require('node:test');
const assert = require('node:assert');
const cpx = require('../src/networks/cpx');
const adgate = require('../src/networks/adgate');
const { md5 } = require('../src/networks/util');

const goodHash = md5('TX1-test-cpx-secret');

test('CPX: accepts correct hash, rejects wrong or missing', () => {
  assert.strictEqual(cpx.verify({ trans_id: 'TX1', hash: goodHash }), true);
  assert.strictEqual(cpx.verify({ trans_id: 'TX1', hash: goodHash.toUpperCase() }), true);
  assert.strictEqual(cpx.verify({ trans_id: 'TX2', hash: goodHash }), false);
  assert.strictEqual(cpx.verify({ trans_id: 'TX1' }), false);
});

test('CPX: status 1 = credit, 2 = reverse, else ignore', () => {
  const base = { trans_id: 'TX1', user_id: '7', amount_usd: '0.50' };
  assert.strictEqual(cpx.parse({ ...base, status: '1' }).action, 'credit');
  assert.strictEqual(cpx.parse({ ...base, status: '2' }).action, 'reverse');
  assert.strictEqual(cpx.parse({ ...base, status: '9' }).action, 'ignore');
  assert.strictEqual(cpx.parse({ ...base, status: '1' }).revenueUsdMicros, 500_000n);
  assert.throws(() => cpx.parse({ ...base, status: '1', user_id: 'abc' }));
});

test('AdGate: needs the secret key AND an allowed IP', () => {
  const q = { key: 'test-adgate-key-123456' };
  assert.strictEqual(adgate.verify(q, '52.42.57.125'), true);
  assert.strictEqual(adgate.verify(q, '::ffff:54.186.70.83'), true);
  assert.strictEqual(adgate.verify(q, '102.89.1.1'), false);           // wrong IP
  assert.strictEqual(adgate.verify({ key: 'wrong' }, '52.42.57.125'), false);
  assert.strictEqual(adgate.verify({}, '52.42.57.125'), false);
});

test('AdGate: approved = credit, rejected = reverse, pending/zero = ignore', () => {
  const base = { conversion_id: 'C1', user_id: '7', amount_usd: '1.20' };
  assert.strictEqual(adgate.parse({ ...base, state: 'approved' }).action, 'credit');
  assert.strictEqual(adgate.parse({ ...base, state: 'rejected' }).action, 'reverse');
  assert.strictEqual(adgate.parse({ ...base, state: 'pending' }).action, 'ignore');
  assert.strictEqual(adgate.parse({ ...base, state: 'approved', amount_usd: '0' }).action, 'ignore');
});
