// =====================================================================
// Handles one postback (a network telling us a task was done or reversed).
// Steps: find network -> check signature -> read values -> update the
// ledger in one transaction -> log everything -> answer the network.
//
// What we answer, and why:
//   200 = "got it, don't send again"   (also for duplicates and unknown users)
//   403 = bad signature (someone faking postbacks)
//   400 = values we can't read
//   500 = our database had a problem -> the network will RETRY later
// =====================================================================
const db = require('../db');
const ledger = require('./ledger');
const networks = require('../networks');
const { PostbackError } = require('../networks/util');

// Never store secrets (AdGate's ?key=...) in the log.
function safeQuery(query) {
  const copy = { ...(query || {}) };
  if ('key' in copy) copy.key = '[hidden]';
  return copy;
}

async function log(entry) {
  // Logged outside the money transaction, so it is saved even if that fails.
  entry = { ...entry, query: safeQuery(entry.query) };
  try {
    await db.query(
      `INSERT INTO postback_log (network_id, ip, method, query, signature_ok, result)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [entry.networkId ?? null, entry.ip ?? null, entry.method ?? null,
       JSON.stringify(entry.query ?? {}), entry.signatureOk ?? null, String(entry.result).slice(0, 500)]
    );
  } catch (err) {
    console.error('postback_log insert failed:', err.message);
  }
}

async function handlePostback({ slug, query, ip, method = 'GET' }) {
  const adapter = networks[slug];
  if (!adapter) return { status: 404, body: 'unknown network' };

  // Note: we accept postbacks even if a network is switched off in the
  // admin panel. Tasks users already finished must still be paid.
  const { rows } = await db.query('SELECT id FROM networks WHERE slug = $1', [slug]);
  if (!rows[0]) return { status: 404, body: 'network not in database' };
  const networkId = rows[0].id;
  const entry = { networkId, ip, method, query };

  const signatureOk = adapter.verify(query, ip);
  entry.signatureOk = signatureOk;
  if (!signatureOk) {
    await log({ ...entry, result: 'bad_signature' });
    return { status: 403, body: 'bad signature' };
  }

  let parsed;
  try {
    parsed = adapter.parse(query);
  } catch (err) {
    await log({ ...entry, result: `bad_request: ${err.message}` });
    return { status: 400, body: 'bad request' };
  }

  if (parsed.action === 'ignore') {
    await log({ ...entry, result: `ignored: ${parsed.reason}` });
    return { status: 200, body: 'OK' };
  }

  const user = await db.query('SELECT id FROM users WHERE id = $1', [parsed.userId]);
  if (!user.rows[0]) {
    await log({ ...entry, result: 'unknown_user' });
    return { status: 200, body: 'OK' };
  }

  try {
    const outcome = await db.withTransaction((client) => {
      const input = { networkId, ...parsed };
      return parsed.action === 'credit'
        ? ledger.creditTask(client, input)
        : ledger.reverseTask(client, input);
    });
    await log({ ...entry, result: outcome.result });
    return { status: 200, body: 'OK', outcome };
  } catch (err) {
    if (err instanceof PostbackError) {
      await log({ ...entry, result: `bad_request: ${err.message}` });
      return { status: 400, body: 'bad request' };
    }
    console.error('postback error:', err);
    await log({ ...entry, result: `error: ${err.message}` });
    return { status: 500, body: 'error, please retry' };
  }
}

module.exports = { handlePostback };
