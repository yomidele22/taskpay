// =====================================================================
// Paystack: Nigerian bank list, account-name lookup, and bank transfers.
// Uses PAYSTACK_SECRET_KEY (sk_test_... while testing, sk_live_... later).
// =====================================================================
const crypto = require('crypto');

const BASE = 'https://api.paystack.co';
let fetchImpl = (...args) => globalThis.fetch(...args); // tests swap this out

class PaystackError extends Error {
  constructor(message, httpStatus) { super(message); this.httpStatus = httpStatus; }
}

function secretKey() {
  const key = process.env.PAYSTACK_SECRET_KEY;
  if (!key) throw new PaystackError('PAYSTACK_SECRET_KEY is not set', 0);
  return key;
}

async function call(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetchImpl(`${BASE}${path}`, {
      method,
      headers: { authorization: `Bearer ${secretKey()}`, 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20_000),
    });
  } catch (err) {
    throw new PaystackError(`Could not reach Paystack: ${err.message}`, 0);
  }
  let data = {};
  try { data = await res.json(); } catch { /* not JSON */ }
  if (!res.ok || data.status === false) {
    throw new PaystackError(data.message || `Paystack error ${res.status}`, res.status);
  }
  return data.data;
}

// Nigerian banks (cached for 6 hours so we don't ask Paystack every time).
let bankCache = { at: 0, banks: [] };
async function listBanks() {
  if (Date.now() - bankCache.at < 6 * 3600_000 && bankCache.banks.length) return bankCache.banks;
  const data = await call('/bank?country=nigeria&currency=NGN&perPage=200');
  const banks = data
    .filter((b) => b.active !== false && b.code)
    .map((b) => ({ code: String(b.code), name: b.name }))
    .sort((a, b) => a.name.localeCompare(b.name));
  bankCache = { at: Date.now(), banks };
  return banks;
}

// Asks the bank for the name on an account number.
async function resolveAccount(accountNumber, bankCode) {
  const q = new URLSearchParams({ account_number: accountNumber, bank_code: bankCode });
  const data = await call(`/bank/resolve?${q}`);
  return { accountName: data.account_name };
}

// Saves the account at Paystack so we can send money to it. Returns RCP_xxx.
async function createRecipient({ name, accountNumber, bankCode }) {
  const data = await call('/transferrecipient', {
    method: 'POST',
    body: { type: 'nuban', name, account_number: accountNumber, bank_code: bankCode, currency: 'NGN' },
  });
  return data.recipient_code;
}

// Sends money. `reference` is ours and unique, so retrying never pays twice.
async function initiateTransfer({ amountKobo, recipientCode, reference, reason }) {
  const data = await call('/transfer', {
    method: 'POST',
    body: { source: 'balance', amount: Number(amountKobo), recipient: recipientCode, reference, reason },
  });
  return { status: data.status, transferCode: data.transfer_code };
}

// Asks Paystack what happened to a transfer. Returns null if it doesn't exist.
async function verifyTransfer(reference) {
  try {
    const data = await call(`/transfer/verify/${encodeURIComponent(reference)}`);
    return { status: data.status, transferCode: data.transfer_code, reason: data.gateway_response || data.reason };
  } catch (err) {
    if (err.httpStatus === 404 || /not found/i.test(err.message)) return null;
    throw err;
  }
}

// Checks a webhook really came from Paystack.
//  - x-paystack-signature: HMAC-SHA512 of the raw body with your secret key
//  - Paystack-Signature (newer): "t=...,v1=whk_id:hex" signed with
//    PAYSTACK_WEBHOOK_SECRET over "t.rawBody"
function verifyWebhook(rawBody, headers) {
  const raw = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody || ''));
  const same = (a, b) => {
    const x = Buffer.from(String(a)); const y = Buffer.from(String(b));
    return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
  };

  const legacy = headers['x-paystack-signature'];
  if (legacy && process.env.PAYSTACK_SECRET_KEY) {
    const expected = crypto.createHmac('sha512', process.env.PAYSTACK_SECRET_KEY).update(raw).digest('hex');
    if (same(expected, String(legacy).toLowerCase())) return true;
  }

  const modern = headers['paystack-signature'];
  const signingSecret = process.env.PAYSTACK_WEBHOOK_SECRET;
  if (modern && signingSecret) {
    const parts = String(modern).split(',').map((p) => p.trim());
    const t = (parts.find((p) => p.startsWith('t=')) || '').slice(2);
    const sigs = parts.filter((p) => p.startsWith('v1=')).map((p) => p.slice(3).split(':').pop());
    if (t) {
      const expected = crypto.createHmac('sha512', signingSecret)
        .update(Buffer.concat([Buffer.from(`${t}.`), raw])).digest('hex');
      if (sigs.some((s) => same(expected, s.toLowerCase()))) return true;
    }
  }
  return false;
}

module.exports = {
  PaystackError, listBanks, resolveAccount, createRecipient, initiateTransfer, verifyTransfer, verifyWebhook,
  _setFetch(fn) { fetchImpl = fn; bankCache = { at: 0, banks: [] }; },
};
