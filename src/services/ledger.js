// =====================================================================
// LEDGER: the only file allowed to move money.
// Every function here takes a `client` that is ALREADY inside a
// transaction (see db.withTransaction), so all its steps succeed or
// fail together.
// =====================================================================
const { usdMicrosToKobo, shareOf } = require('./money');

async function getSettings(client) {
  const { rows } = await client.query('SELECT key, value FROM app_settings');
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

async function getNetwork(client, networkId) {
  const { rows } = await client.query(
    'SELECT id, user_share_bps, hold_days FROM networks WHERE id = $1',
    [networkId]
  );
  if (!rows[0]) throw new Error(`Unknown network id ${networkId}`);
  return rows[0];
}

// Works out naira amounts for a task from the USD the network pays you.
async function priceTask(client, networkId, revenueUsdMicros) {
  const network = await getNetwork(client, networkId);
  const settings = await getSettings(client);
  const fx = BigInt(settings.fx_kobo_per_usd);
  const grossKobo = usdMicrosToKobo(revenueUsdMicros, fx);
  const userKobo = shareOf(grossKobo, network.user_share_bps);
  return { network, settings, fx, grossKobo, userKobo };
}

// ---------------------------------------------------------------------
// creditTask: a network says "user X completed a task, I'll pay you $Y".
// Results:
//   'credited'          user got their share (held for hold_days)
//   'credited_zero'     recorded, but the share rounds to ₦0.00
//   'duplicate'         we already credited this transaction: do nothing
//   'already_reversed'  the reversal arrived first: never credit it
// ---------------------------------------------------------------------
async function creditTask(client, { networkId, externalTxnId, userId, revenueUsdMicros, offerName = null, userIp = null }) {
  const { network, settings, fx, grossKobo, userKobo } = await priceTask(client, networkId, revenueUsdMicros);

  // Record the transaction. If this (network, txn id) already exists,
  // Postgres does nothing and returns no row: that is our duplicate check.
  const inserted = await client.query(
    `INSERT INTO network_transactions
       (network_id, external_txn_id, user_id, offer_name, revenue_usd_micros,
        fx_kobo_per_usd, gross_kobo, user_kobo, user_ip)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     ON CONFLICT (network_id, external_txn_id) DO NOTHING
     RETURNING id`,
    [networkId, externalTxnId, userId, offerName, String(revenueUsdMicros),
     String(fx), String(grossKobo), String(userKobo), userIp]
  );

  if (inserted.rows.length === 0) {
    const { rows } = await client.query(
      'SELECT status FROM network_transactions WHERE network_id = $1 AND external_txn_id = $2',
      [networkId, externalTxnId]
    );
    return { result: rows[0].status === 'reversed' ? 'already_reversed' : 'duplicate' };
  }

  const networkTxnId = inserted.rows[0].id;
  if (userKobo === 0n) return { result: 'credited_zero', networkTxnId, userKobo };

  // The user's share, locked for hold_days before it can be withdrawn.
  const reward = await client.query(
    `INSERT INTO ledger_entries (user_id, amount_kobo, entry_type, available_at, network_txn_id)
     VALUES ($1, $2, 'task_reward', now() + make_interval(days => $3), $4)
     RETURNING available_at`,
    [userId, String(userKobo), network.hold_days, networkTxnId]
  );
  const availableAt = reward.rows[0].available_at;

  // Small referral bonus: paid out of YOUR share, only for this user's
  // real tasks, only in their first N days, only one level deep.
  let referralBonusKobo = 0n;
  const ref = await client.query(
    `SELECT r.id AS referrer_id
       FROM users u JOIN users r ON r.id = u.referred_by
      WHERE u.id = $1 AND r.id <> u.id AND r.status = 'active'
        AND u.created_at > now() - make_interval(days => $2)`,
    [userId, Number(settings.referral_bonus_max_days || 0)]
  );
  if (ref.rows[0]) {
    referralBonusKobo = shareOf(userKobo, Number(settings.referral_bonus_bps || 0));
    if (referralBonusKobo > 0n) {
      await client.query(
        `INSERT INTO ledger_entries (user_id, amount_kobo, entry_type, available_at, network_txn_id)
         VALUES ($1, $2, 'referral_bonus', $3, $4)`,
        [ref.rows[0].referrer_id, String(referralBonusKobo), availableAt, networkTxnId]
      );
    }
  }

  return { result: 'credited', networkTxnId, userKobo, referralBonusKobo };
}

// ---------------------------------------------------------------------
// reverseTask: a network says "that task was fraud / charged back".
// Results:
//   'reversed'                money taken back from the user (and referrer)
//   'reversed_before_credit'  we never credited it; we record it so a
//                             late credit postback is ignored
//   'duplicate_reversal'      already reversed: do nothing
// ---------------------------------------------------------------------
async function reverseTask(client, { networkId, externalTxnId, userId, revenueUsdMicros, offerName = null, userIp = null }) {
  const find = () => client.query(
    `SELECT id, status FROM network_transactions
      WHERE network_id = $1 AND external_txn_id = $2
      FOR UPDATE`,                       // lock the row while we work on it
    [networkId, externalTxnId]
  );

  let { rows } = await find();

  if (!rows[0]) {
    const { fx, grossKobo, userKobo } = await priceTask(client, networkId, revenueUsdMicros);
    const ins = await client.query(
      `INSERT INTO network_transactions
         (network_id, external_txn_id, user_id, offer_name, revenue_usd_micros,
          fx_kobo_per_usd, gross_kobo, user_kobo, user_ip, status, reversed_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'reversed', now())
       ON CONFLICT (network_id, external_txn_id) DO NOTHING
       RETURNING id`,
      [networkId, externalTxnId, userId, offerName, String(revenueUsdMicros),
       String(fx), String(grossKobo), String(userKobo), userIp]
    );
    if (ins.rows[0]) return { result: 'reversed_before_credit', networkTxnId: ins.rows[0].id };
    ({ rows } = await find()); // a credit slipped in at the same moment: reverse it below
  }

  const txn = rows[0];
  if (txn.status === 'reversed') return { result: 'duplicate_reversal', networkTxnId: txn.id };

  await client.query(
    `UPDATE network_transactions SET status = 'reversed', reversed_at = now() WHERE id = $1`,
    [txn.id]
  );

  // Add NEGATIVE rows that cancel the original reward and referral bonus.
  // If the reward is still on hold, the reversal shares its date, so the
  // two cancel out inside "pending" and "available" never dips.
  const reversed = await client.query(
    `INSERT INTO ledger_entries (user_id, amount_kobo, entry_type, available_at, network_txn_id)
     SELECT user_id,
            -amount_kobo,
            CASE entry_type WHEN 'task_reward' THEN 'task_reversal' ELSE 'referral_reversal' END,
            GREATEST(available_at, now()),
            network_txn_id
       FROM ledger_entries
      WHERE network_txn_id = $1 AND entry_type IN ('task_reward', 'referral_bonus')
     RETURNING entry_type, amount_kobo`,
    [txn.id]
  );

  const userRow = reversed.rows.find((r) => r.entry_type === 'task_reversal');
  return {
    result: 'reversed',
    networkTxnId: txn.id,
    reversedKobo: userRow ? -BigInt(userRow.amount_kobo) : 0n,
  };
}

// ---------------------------------------------------------------------
// getBalance: adds up the user's ledger rows.
//   available = can withdraw now, pending = still on hold.
// "Now" always comes from the DATABASE clock, never this computer's clock,
// because the two can differ by a few seconds.
// `asOf` lets tests ask "what will it be in 4 days?".
// ---------------------------------------------------------------------
async function getBalance(client, userId, asOf = null) {
  const { rows } = await client.query(
    `WITH t AS (SELECT COALESCE($2::timestamptz, now()) AS at)
     SELECT COALESCE(SUM(amount_kobo) FILTER (WHERE available_at <= t.at), 0) AS available,
            COALESCE(SUM(amount_kobo) FILTER (WHERE available_at >  t.at), 0) AS pending
       FROM ledger_entries, t WHERE user_id = $1`,
    [userId, asOf]
  );
  const available = BigInt(rows[0].available);
  const pending = BigInt(rows[0].pending);
  return { available, pending, total: available + pending };
}

module.exports = { creditTask, reverseTask, getBalance, getSettings };
