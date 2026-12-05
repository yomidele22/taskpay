// Pretends to be a network and sends a postback to YOUR running server,
// then prints the user's balance. Use it to test before networks approve you.
//
//   npm run fake-postback -- <network> <credit|reverse> <userId> <txnId> <usd>
//   npm run fake-postback -- cpx credit 1 TEST-001 0.80
//   npm run fake-postback -- cpx reverse 1 TEST-001 0.80
//   npm run fake-postback -- adgate credit 1 AG-001 1.20
const config = require('../src/config');
const db = require('../src/db');
const ledger = require('../src/services/ledger');
const { md5 } = require('../src/networks/util');
const { formatNaira } = require('../src/services/money');

async function main() {
  const [network, action, userId, txnId, usd] = process.argv.slice(2);
  if (!network || !action || !userId || !txnId || !usd) {
    console.log('Usage: npm run fake-postback -- <cpx|adgate> <credit|reverse> <userId> <txnId> <usd>');
    process.exit(1);
  }

  let url;
  if (network === 'cpx') {
    const secret = config.networks.cpx.secret;
    if (!secret) throw new Error('Set CPX_SECURE_HASH in .env first');
    const params = new URLSearchParams({
      status: action === 'credit' ? '1' : '2',
      trans_id: txnId, user_id: userId, amount_usd: usd, ip: '102.89.0.1',
      hash: md5(`${txnId}-${secret}`),
    });
    url = `${config.baseUrl}/postback/cpx?${params}`;
  } else if (network === 'adgate') {
    const key = config.networks.adgate.postbackKey;
    if (!key) throw new Error('Set ADGATE_POSTBACK_KEY in .env first');
    const params = new URLSearchParams({
      key, state: action === 'credit' ? 'approved' : 'rejected',
      conversion_id: txnId, user_id: userId, amount_usd: usd, offer_name: 'Test offer',
    });
    url = `${config.baseUrl}/postback/adgate?${params}`;
  } else {
    throw new Error('network must be cpx or adgate');
  }

  const res = await fetch(url);
  console.log(`Server answered: ${res.status} ${await res.text()}`);

  const latest = await db.query(
    'SELECT result FROM postback_log ORDER BY id DESC LIMIT 1'
  );
  console.log(`What happened:   ${latest.rows[0]?.result}`);

  const bal = await ledger.getBalance(db.pool, userId);
  console.log(`User ${userId} balance -> available ${formatNaira(bal.available)}, on hold ${formatNaira(bal.pending)}`);
  await db.pool.end();
}

main().catch((err) => { console.error('Error:', err.message); process.exit(1); });
