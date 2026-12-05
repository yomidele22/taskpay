// =====================================================================
// Numbers and controls for the admin dashboard.
// =====================================================================
const db = require('../db');
const { logAdmin } = require('./payouts');

class AdminError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const big = (v) => BigInt(v ?? 0);

// days = null means "all time".
async function summary(days = null) {
  const since = days ? `now() - make_interval(days => ${Number(days)})` : "'-infinity'::timestamptz";

  const tx = await db.query(
    `SELECT n.slug, n.name,
            COUNT(t.id) FILTER (WHERE t.status = 'credited')                   AS tasks,
            COUNT(t.id) FILTER (WHERE t.status = 'reversed')                   AS reversed,
            COALESCE(SUM(t.gross_kobo) FILTER (WHERE t.status = 'credited'),0) AS gross_kobo,
            COALESCE(SUM(t.user_kobo)  FILTER (WHERE t.status = 'credited'),0) AS user_kobo,
            COALESCE(SUM(t.revenue_usd_micros) FILTER (WHERE t.status = 'credited'),0) AS revenue_usd_micros
       FROM networks n
       LEFT JOIN network_transactions t ON t.network_id = n.id AND t.created_at >= ${since}
      GROUP BY n.id ORDER BY n.id`
  );

  const ref = await db.query(
    `SELECT COALESCE(SUM(amount_kobo), 0) AS net FROM ledger_entries
      WHERE entry_type IN ('referral_bonus','referral_reversal') AND created_at >= ${since}`
  );
  const adj = await db.query(
    `SELECT COALESCE(SUM(amount_kobo), 0) AS net FROM ledger_entries
      WHERE entry_type = 'admin_adjustment' AND created_at >= ${since}`
  );
  const paid = await db.query(
    `SELECT COUNT(*) AS n, COALESCE(SUM(amount_kobo),0) AS kobo FROM withdrawals
      WHERE status = 'paid' AND paid_at >= ${since}`
  );
  const open = await db.query(
    `SELECT COUNT(*) AS n, COALESCE(SUM(amount_kobo),0) AS kobo FROM withdrawals
      WHERE status IN ('pending','approved','processing')`
  );
  const owed = await db.query(
    `SELECT COALESCE(SUM(amount_kobo) FILTER (WHERE available_at <= now()), 0) AS available,
            COALESCE(SUM(amount_kobo) FILTER (WHERE available_at >  now()), 0) AS pending
       FROM ledger_entries`
  );
  const users = await db.query(
    `SELECT COUNT(*) AS total,
            COUNT(*) FILTER (WHERE created_at >= ${since}) AS new_in_period
       FROM users`
  );

  const networks = tx.rows.map((r) => ({
    slug: r.slug, name: r.name, tasks: Number(r.tasks), reversed: Number(r.reversed),
    grossKobo: String(r.gross_kobo), userKobo: String(r.user_kobo),
    marginKobo: String(big(r.gross_kobo) - big(r.user_kobo)),
    revenueUsdMicros: String(r.revenue_usd_micros),
  }));
  const gross = networks.reduce((s, n) => s + big(n.grossKobo), 0n);
  const toUsers = networks.reduce((s, n) => s + big(n.userKobo), 0n);
  const referral = big(ref.rows[0].net);
  const adjustments = big(adj.rows[0].net);

  return {
    days,
    networkEarningsKobo: String(gross),          // what networks owe/paid you (in naira)
    userEarningsKobo: String(toUsers),           // what you credited users for tasks
    referralBonusKobo: String(referral),         // referral bonuses (net of reversals)
    adjustmentsKobo: String(adjustments),
    marginKobo: String(gross - toUsers - referral - adjustments), // what you keep
    paidOut: { count: Number(paid.rows[0].n), kobo: String(paid.rows[0].kobo) },
    openWithdrawals: { count: Number(open.rows[0].n), kobo: String(open.rows[0].kobo) },
    owedToUsers: { availableKobo: String(owed.rows[0].available), onHoldKobo: String(owed.rows[0].pending) },
    users: { total: Number(users.rows[0].total), newInPeriod: Number(users.rows[0].new_in_period) },
    networks,
  };
}

async function listWithdrawals(status = 'open') {
  const filter = status === 'open'
    ? "w.status IN ('pending','approved','processing')"
    : 'w.status = $1';
  const params = status === 'open' ? [] : [status];
  const { rows } = await db.query(
    `SELECT w.id, w.user_id, u.email, w.amount_kobo, w.status, w.reference, w.failure_reason,
            w.created_at, w.reviewed_at, w.paid_at,
            b.bank_name, b.account_number, b.account_name,
            (SELECT COUNT(*) FROM user_devices d1
               JOIN user_devices d2 ON d2.device_hash = d1.device_hash AND d2.user_id <> d1.user_id
              WHERE d1.user_id = w.user_id) AS shared_device_links,
            (SELECT COUNT(*) FROM network_transactions t WHERE t.user_id = w.user_id AND t.status = 'reversed') AS reversals
       FROM withdrawals w
       JOIN users u ON u.id = w.user_id
       JOIN bank_accounts b ON b.id = w.bank_account_id
      WHERE ${filter}
      ORDER BY w.id ${status === 'open' ? 'ASC' : 'DESC'} LIMIT 200`,
    params
  );
  return rows;
}

async function listUsers(q = '') {
  const search = String(q || '').trim().toLowerCase();
  const { rows } = await db.query(
    `SELECT u.id, u.email, u.status, u.is_admin, u.created_at, host(u.signup_ip) AS signup_ip,
            u.referred_by,
            COALESCE((SELECT SUM(amount_kobo) FROM ledger_entries l WHERE l.user_id = u.id AND l.available_at <= now()),0) AS available_kobo,
            COALESCE((SELECT SUM(amount_kobo) FROM ledger_entries l WHERE l.user_id = u.id AND l.available_at > now()),0)  AS pending_kobo,
            (SELECT COUNT(*) FROM network_transactions t WHERE t.user_id = u.id AND t.status = 'credited') AS tasks,
            (SELECT COUNT(*) FROM network_transactions t WHERE t.user_id = u.id AND t.status = 'reversed') AS reversals,
            (SELECT COUNT(DISTINCT d2.user_id) FROM user_devices d1
               JOIN user_devices d2 ON d2.device_hash = d1.device_hash AND d2.user_id <> d1.user_id
              WHERE d1.user_id = u.id) AS users_sharing_device
       FROM users u
      WHERE ($1 = '' OR lower(u.email) LIKE '%' || $1 || '%' OR u.id::text = $1)
      ORDER BY u.id DESC LIMIT 100`,
    [search]
  );
  return rows;
}

async function setUserStatus(adminId, userId, status) {
  if (!['active', 'suspended', 'banned'].includes(status)) throw new AdminError(400, 'Invalid status.');
  if (String(adminId) === String(userId)) throw new AdminError(400, "You can't change your own status.");
  return db.withTransaction(async (client) => {
    const { rows } = await client.query('UPDATE users SET status = $2 WHERE id = $1 RETURNING id', [userId, status]);
    if (!rows[0]) throw new AdminError(404, 'User not found.');
    if (status !== 'active') await client.query('DELETE FROM sessions WHERE user_id = $1', [userId]);
    await logAdmin(client, adminId, `user.${status}`, 'user', userId);
    return { ok: true };
  });
}

// Manual correction (+ adds money, - removes). A note is required.
async function adjustBalance(adminId, userId, amountKoboInput, note) {
  const s = String(amountKoboInput ?? '').trim();
  if (!/^-?\d{1,15}$/.test(s) || BigInt(s) === 0n) throw new AdminError(400, 'Amount must be a non-zero number of kobo.');
  const why = String(note || '').trim();
  if (why.length < 3) throw new AdminError(400, 'Please write a reason.');
  return db.withTransaction(async (client) => {
    const u = await client.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [userId]);
    if (!u.rows[0]) throw new AdminError(404, 'User not found.');
    await client.query(
      `INSERT INTO ledger_entries (user_id, amount_kobo, entry_type, note, created_by)
       VALUES ($1, $2, 'admin_adjustment', $3, $4)`,
      [userId, s, why.slice(0, 300), adminId]
    );
    await logAdmin(client, adminId, 'user.adjust_balance', 'user', userId, { amount_kobo: s, note: why });
    return { ok: true };
  });
}

// Settings the admin may change, with checks.
const EDITABLE = {
  fx_kobo_per_usd: (v) => /^\d{4,8}$/.test(v) || 'Rate in kobo per $1, e.g. 155000 for ₦1,550.',
  min_withdrawal_kobo: (v) => (/^\d{1,10}$/.test(v) && Number(v) >= 10000) || 'At least 10000 kobo (₦100).',
  referral_bonus_bps: (v) => (/^\d{1,4}$/.test(v) && Number(v) <= 2000) || 'Between 0 and 2000 (0–20%).',
  referral_bonus_max_days: (v) => (/^\d{1,3}$/.test(v)) || 'Number of days, 0–999.',
  withdrawals_enabled: (v) => ['true', 'false'].includes(v) || 'true or false.',
};

async function getSettings() {
  const { rows } = await db.query('SELECT key, value, updated_at FROM app_settings ORDER BY key');
  return rows;
}

async function setSetting(adminId, key, value) {
  const check = EDITABLE[key];
  if (!check) throw new AdminError(400, 'This setting cannot be changed here.');
  const v = String(value ?? '').trim();
  const ok = check(v);
  if (ok !== true) throw new AdminError(400, ok);
  return db.withTransaction(async (client) => {
    const old = await client.query('SELECT value FROM app_settings WHERE key = $1', [key]);
    await client.query(
      `INSERT INTO app_settings (key, value, updated_at) VALUES ($1, $2, now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [key, v]
    );
    await logAdmin(client, adminId, 'setting.change', 'setting', key, { from: old.rows[0]?.value, to: v });
    return { ok: true };
  });
}

async function setNetworkEnabled(adminId, slug, enabled) {
  return db.withTransaction(async (client) => {
    const { rows } = await client.query('UPDATE networks SET enabled = $2 WHERE slug = $1 RETURNING id', [slug, Boolean(enabled)]);
    if (!rows[0]) throw new AdminError(404, 'Network not found.');
    await logAdmin(client, adminId, 'network.enabled', 'network', slug, { enabled: Boolean(enabled) });
    return { ok: true };
  });
}

async function recentPostbacks(limit = 100) {
  const { rows } = await db.query(
    `SELECT p.id, n.slug AS network, host(p.ip) AS ip, p.signature_ok, p.result, p.created_at,
            p.query->>'user_id' AS user_id,
            COALESCE(p.query->>'trans_id', p.query->>'conversion_id') AS txn,
            p.query->>'amount_usd' AS amount_usd
       FROM postback_log p LEFT JOIN networks n ON n.id = p.network_id
      ORDER BY p.id DESC LIMIT $1`,
    [Math.min(Number(limit) || 100, 500)]
  );
  return rows;
}

async function recentActions(limit = 50) {
  const { rows } = await db.query(
    `SELECT a.id, u.email AS admin, a.action, a.target_type, a.target_id, a.details, a.created_at
       FROM admin_actions a JOIN users u ON u.id = a.admin_id
      ORDER BY a.id DESC LIMIT $1`,
    [Math.min(Number(limit) || 50, 200)]
  );
  return rows;
}

module.exports = {
  AdminError, summary, listWithdrawals, listUsers, setUserStatus, adjustBalance,
  getSettings, setSetting, setNetworkEnabled, recentPostbacks, recentActions,
};
