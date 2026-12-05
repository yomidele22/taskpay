// Money helpers. We NEVER use normal JavaScript decimals for money,
// because 0.1 + 0.2 = 0.30000000000000004 in JavaScript.
// Instead we use whole numbers (BigInt) of the smallest unit:
//   kobo for naira, micro-dollars for USD.

const USD_MICROS = 1_000_000n; // $1 = 1,000,000 micro-dollars

// "1.25" (text from a network) -> 1250000n micro-dollars.
// Throws if the text is not a plain positive number.
function parseUsdToMicros(text) {
  const s = String(text ?? '').trim();
  if (!/^\d+(\.\d+)?$/.test(s)) {
    throw new Error(`Invalid USD amount: "${s}"`);
  }
  const [whole, fraction = ''] = s.split('.');
  // Keep 6 digits after the dot (extra digits are dropped, never rounded up).
  const micros = (fraction + '000000').slice(0, 6);
  return BigInt(whole) * USD_MICROS + BigInt(micros);
}

// micro-dollars x (kobo per $1) -> kobo, rounded DOWN.
function usdMicrosToKobo(usdMicros, fxKoboPerUsd) {
  return (BigInt(usdMicros) * BigInt(fxKoboPerUsd)) / USD_MICROS;
}

// Percentage in basis points (6000 = 60%), rounded DOWN.
// Rounding down means any leftover fraction of a kobo stays with you.
function shareOf(amountKobo, bps) {
  return (BigInt(amountKobo) * BigInt(bps)) / 10_000n;
}

// 123456n kobo -> "₦1,234.56"
function formatNaira(kobo) {
  const k = BigInt(kobo);
  const sign = k < 0n ? '-' : '';
  const abs = k < 0n ? -k : k;
  const naira = (abs / 100n).toLocaleString('en-NG');
  const rest = String(abs % 100n).padStart(2, '0');
  return `${sign}₦${naira}.${rest}`;
}

module.exports = { parseUsdToMicros, usdMicrosToKobo, shareOf, formatNaira };
