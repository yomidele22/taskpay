// Checks the "only our own site may call the API" guard. Needs no database.
const test = require('node:test');
const assert = require('node:assert');
const { apiGuard } = require('../src/middleware/security');

function run(headers, method = 'POST') {
  const h = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  const req = { method, get: (n) => h[n.toLowerCase()], is: (t) => (h['content-type'] || '').includes(t.split('/')[1]) };
  let status = 200, passed = false;
  const res = { status(s) { status = s; return this; }, json() { return this; } };
  apiGuard(req, res, () => { passed = true; });
  return passed ? 'pass' : status;
}

test('same host passes; other sites are blocked', () => {
  const json = { 'content-type': 'application/json' };
  assert.strictEqual(run({ ...json, host: 'taskpay.ng', origin: 'https://taskpay.ng' }), 'pass');
  assert.strictEqual(run({ ...json, host: 'taskpay.ng', origin: 'https://evil.com' }), 403);
  assert.strictEqual(run({ ...json, host: 'taskpay.ng' }), 'pass'); // no Origin header
});

test('Vercel internal host: passes when the public host is forwarded or configured', () => {
  const json = { 'content-type': 'application/json' };
  const internal = { ...json, host: 'app-internal.vercel.internal', origin: 'https://taskpay-xyz.vercel.app' };
  assert.strictEqual(run(internal), 403);
  assert.strictEqual(run({ ...internal, 'x-forwarded-host': 'taskpay-xyz.vercel.app' }), 'pass');
  process.env.VERCEL_URL = 'taskpay-xyz.vercel.app';
  assert.strictEqual(run(internal), 'pass');
  delete process.env.VERCEL_URL;
  process.env.BASE_URL = 'https://taskpay-xyz.vercel.app/';
  assert.strictEqual(run(internal), 'pass');
  delete process.env.BASE_URL;
});

test('non-JSON POST is refused; GET always allowed', () => {
  assert.strictEqual(run({ 'content-type': 'application/x-www-form-urlencoded', host: 'a.ng' }), 415);
  assert.strictEqual(run({ host: 'a.ng', origin: 'https://evil.com' }, 'GET'), 'pass');
});
