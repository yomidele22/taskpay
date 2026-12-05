// Checks the money maths. Needs no database.  Run: npm test
const test = require('node:test');
const assert = require('node:assert');
const { parseUsdToMicros, usdMicrosToKobo, shareOf, formatNaira } = require('../src/services/money');

test('reads USD text exactly, no floating point errors', () => {
  assert.strictEqual(parseUsdToMicros('1'), 1_000_000n);
  assert.strictEqual(parseUsdToMicros('0.10'), 100_000n);
  assert.strictEqual(parseUsdToMicros('0.0125'), 12_500n);
  assert.strictEqual(parseUsdToMicros('2.1234567'), 2_123_456n); // extra digits dropped
});

test('rejects bad USD text', () => {
  for (const bad of ['', '-1', 'abc', '1,000', '1e3', null, undefined]) {
    assert.throws(() => parseUsdToMicros(bad));
  }
});

test('converts USD to kobo and takes 60%, rounding down', () => {
  const gross = usdMicrosToKobo(parseUsdToMicros('0.80'), 150_000n); // $0.80 at ₦1,500
  assert.strictEqual(gross, 120_000n);                                 // ₦1,200.00
  assert.strictEqual(shareOf(gross, 6000), 72_000n);                   // ₦720.00
  assert.strictEqual(shareOf(1n, 6000), 0n);                           // never rounds up
});

test('formats naira', () => {
  assert.strictEqual(formatNaira(123_456n), '₦1,234.56');
  assert.strictEqual(formatNaira(-5n), '-₦0.05');
});
