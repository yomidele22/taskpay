// =====================================================================
// Withdrawals: bank accounts, withdrawal requests, admin approval,
// Paystack transfers and their results.
//
// Money safety rules used here:
//  * The user's row is LOCKED while we check their balance and create the
//    withdrawal, so two requests at the same moment can't both pass.
//  * The money is taken from the ledger the moment they request (a
//    negative 'withdrawal' row). If rejected or failed, a 'withdrawal_refund'
//    row gives it back. Each can only happen once per withdrawal.
//  * Every Paystack transfer uses our unique reference, so a retry can
//    never pay twice.
// =====================================================================
const crypto = require('crypto');
const db = require('../db');
const config = require('../config');
const ledger = require('./ledger');
const paystack = require('./paystack');
const { formatNaira } = require('./money');

const MAX_BANK_ACCOUNTS = 3;

class PayoutError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

async function logAdmin(client, adminId, action, targetType, targetId, details = {}) {
  await client.query(
    `INSERT INTO admin_actions (admin_id, action, target_type, target_id, details)
     VALUES ($1, $2, $3, $4, $5)`,
    [adminId, action, targetType, String(targetId), JSON.stringify(details)]
  );
}

// ---------------------------------------------------------------------
// Bank accounts
// ---------------------------------------------------------------------
async function getBankAccount(userId) {
  const { rows } = await db.query(
    `SELECT id, bank_code, bank_name, account_number, account_name, created_at
       FROM bank_accounts WHERE user_id = $1 ORDER BY id DESC LIMIT 1`,
    [userId]
  );
  return rows[0] || null;
}

// Step 1 (preview): look up the name on the account so the user can confirm.
async function lookupAccount(bankCode, accountNumber) {
  const acct = String(accountNumber || '').trim();
  const code = String(bankCode || '').trim();
  if (!/^\d{10}$/.test(acct)) throw new PayoutError(400, 'Account number must be exactly 10 digits.');
  const banks = await paystack.listBanks();
  const bank = banks.find((b) => b.code === code);
  if (!bank) throw new PayoutError(400, 'Please choose your bank from the list.');
  try {
    const { accountName } = await paystack.resolveAccount(acct, code);
    return { bankCode: code, bankName: bank.name, accountNumber: acct, accountName };
  } catch (err) {
    if (err instanceof paystack.PaystackError && err.httpStatus >= 400 && err.httpStatus < 500) {
      throw new PayoutError(400, 'We could not find that account. Check the number and bank.');
    }
    throw err;
  }
}

// Step 2 (save): saves the account. One bank account can belong to ONE user only.
async function saveBankAccount(userId, bankCode, accountNumber) {
  const info = await lookupAccount(bankCode, accountNumber);

  const owner = await db.query(
    'SELECT user_id FROM bank_accounts WHERE bank_code = $1 AND account_number = $2',
    [info.bankCode, info.accountNumber]
  );
  if (owner.rows[0]) {
    if (String(owner.rows[0].user_id) !== String(userId)) {
      throw new PayoutError(409, 'This bank account is already linked to another TaskPay account.');
    }
    return getBankAccount(userId); // already theirs
  }

  const count = await db.query('SELECT count(*) AS n FROM bank_accounts WHERE user_id = $1', [userId]);
  if (Number(count.rows[0].n) >= MAX_BANK_ACCOUNTS) {
    throw new PayoutError(400, 'You have changed bank accounts too many times. Please contact support.');
  }
  const open = await db.query(
    "SELECT 1 FROM withdrawals WHERE user_id = $1 AND status IN ('pending','approved','processing')", [userId]
  );
  if (open.rows[0]) throw new PayoutError(409, 'You can change your bank account after your current withdrawal is finished.');

  const recipientCode = await paystack.createRecipient({
    name: info.accountName, accountNumber: info.accountNumber, bankCode: info.bankCode,
  });
  try {
    await db.query(
      `INSERT INTO bank_accounts (user_id, bank_code, bank_name, account_number, account_name, recipient_code)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [userId, info.bankCode, info.bankName, info.accountNumber, info.accountName, recipientCode]
    );
  } catch (err) {
    if (err.code === '23505') throw new PayoutError(409, 'This bank account is already linked to another TaskPay account.');
    throw err;
  }
  return getBankAccount(userId);
}

// ---------------------------------------------------------------------
// Withdrawal requests (by users)
// ---------------------------------------------------------------------
function parseKobo(value) {
  const s = String(value ?? '').trim();
  if (!/^\d{1,15}$/.test(s)) throw new PayoutError(400, 'Please enter a valid amount.');
  return BigInt(s);
}

async function requestWithdrawal(userId, amountKoboInput) {
  const amount = parseKobo(amountKoboInput);

  return db.withTransaction(async (client) => {
    const settings = await ledger.getSettings(client);
    if (settings.withdrawals_enabled === 'false') {
      throw new PayoutError(503, 'Withdrawals are paused for a short while. Please try again later.');
    }
    const min = BigInt(settings.min_withdrawal_kobo || '0');
    if (amount < min) throw new PayoutError(400, `The minimum withdrawal is ${formatNaira(min)}.`);

    // LOCK this user's row until we finish. A second request waits here.
    const u = await client.query(
      'SELECT id, status, email_verified_at FROM users WHERE id = $1 FOR UPDATE', [userId]
    );
    const user = u.rows[0];
    if (!user || user.status !== 'active') throw new PayoutError(403, 'Your account cannot withdraw right now.');
    if (config.requireEmailVerification && !user.email_verified_at) {
      throw new PayoutError(403, 'Please confirm your email before withdrawing.');
    }

    const bank = await client.query(
      'SELECT id, recipient_code FROM bank_accounts WHERE user_id = $1 ORDER BY id DESC LIMIT 1', [userId]
    );
    if (!bank.rows[0]) throw new PayoutError(400, 'Please add your bank account first.');

    const open = await client.query(
      "SELECT 1 FROM withdrawals WHERE user_id = $1 AND status IN ('pending','approved','processing')", [userId]
    );
    if (open.rows[0]) throw new PayoutError(409, 'You already have a withdrawal in progress.');

    const bal = await ledger.getBalance(client, userId);
    if (amount > bal.available) {
      throw new PayoutError(400, `You can withdraw up to ${formatNaira(bal.available > 0n ? bal.available : 0n)}.`);
    }

    const reference = `tpw_${crypto.randomBytes(10).toString('hex')}`;
    const w = await client.query(
      `INSERT INTO withdrawals (user_id, bank_account_id, amount_kobo, reference)
       VALUES ($1, $2, $3, $4) RETURNING id, status, amount_kobo, reference, created_at`,
      [userId, bank.rows[0].id, String(amount), reference]
    );
    await client.query(
      `INSERT INTO ledger_entries (user_id, amount_kobo, entry_type, withdrawal_id)
       VALUES ($1, $2, 'withdrawal', $3)`,
      [userId, String(-amount), w.rows[0].id]
    );
    return w.rows[0];
  });
}

async function listUserWithdrawals(userId) {
  const { rows } = await db.query(
    `SELECT w.id, w.amount_kobo, w.status, w.failure_reason, w.created_at, w.paid_at,
            b.bank_name, b.account_number
       FROM withdrawals w JOIN bank_accounts b ON b.id = w.bank_account_id
      WHERE w.user_id = $1 ORDER BY w.id DESC LIMIT 50`,
    [userId]
  );
  return rows;
}

// ---------------------------------------------------------------------
// Results (used by admin actions and Paystack webhooks)
// ---------------------------------------------------------------------
async function markPaid(withdrawalId, transferCode = null) {
  const { rows } = await db.query(
    `UPDATE withdrawals SET status = 'paid', paid_at = now(), failure_reason = NULL,
            paystack_transfer_code = COALESCE($2, paystack_transfer_code)
      WHERE id = $1 AND status IN ('approved', 'processing') RETURNING id`,
    [withdrawalId, transferCode]
  );
  return rows.length > 0;
}

// Failed or reversed: give the money back to the user's balance (once).
async function markFailed(withdrawalId, reason, { allowFromPaid = false } = {}) {
  return db.withTransaction(async (client) => {
    const fromStatuses = allowFromPaid ? ['approved', 'processing', 'paid'] : ['approved', 'processing'];
    const { rows } = await client.query(
      `UPDATE withdrawals SET status = 'failed', failure_reason = $2
        WHERE id = $1 AND status = ANY($3::text[]) RETURNING user_id, amount_kobo`,
      [withdrawalId, String(reason || 'Transfer failed').slice(0, 300), `{${fromStatuses.join(',')}}`]
    );
    if (!rows[0]) return false;
    await client.query(
      `INSERT INTO ledger_entries (user_id, amount_kobo, entry_type, withdrawal_id)
       VALUES ($1, $2, 'withdrawal_refund', $3)
       ON CONFLICT DO NOTHING`,
      [rows[0].user_id, rows[0].amount_kobo, withdrawalId]
    );
    return true;
  });
}

async function applyTransferStatus(withdrawalId, status, transferCode, reason) {
  if (status === 'success') return { result: (await markPaid(withdrawalId, transferCode)) ? 'paid' : 'unchanged' };
  if (status === 'failed' || status === 'reversed') {
    const changed = await markFailed(withdrawalId, reason || `Transfer ${status}`, { allowFromPaid: status === 'reversed' });
    return { result: changed ? 'failed_refunded' : 'unchanged' };
  }
  // pending / received / queued / otp: still on its way
  const note = status === 'otp'
    ? 'Paystack wants an OTP: turn OFF "Confirm transfers with OTP" in Paystack settings, then Refresh.'
    : null;
  await db.query(
    `UPDATE withdrawals SET paystack_transfer_code = COALESCE($2, paystack_transfer_code), failure_reason = $3
      WHERE id = $1`,
    [withdrawalId, transferCode || null, note]
  );
  return { result: `processing (${status})` };
}

// ---------------------------------------------------------------------
// Admin actions
// ---------------------------------------------------------------------
async function approveWithdrawal(adminId, withdrawalId) {
  // 1. Claim it: pending -> processing (only one admin click can win).
  const w = await db.withTransaction(async (client) => {
    const { rows } = await client.query(
      `SELECT w.id, w.amount_kobo, w.reference, w.status, b.recipient_code
         FROM withdrawals w JOIN bank_accounts b ON b.id = w.bank_account_id
        WHERE w.id = $1 FOR UPDATE OF w`,
      [withdrawalId]
    );
    const row = rows[0];
    if (!row) throw new PayoutError(404, 'Withdrawal not found.');
    if (row.status !== 'pending') throw new PayoutError(409, `This withdrawal is already ${row.status}.`);
    await client.query(
      `UPDATE withdrawals SET status = 'processing', reviewed_by = $2, reviewed_at = now(), failure_reason = NULL
        WHERE id = $1`,
      [withdrawalId, adminId]
    );
    await logAdmin(client, adminId, 'withdrawal.approve', 'withdrawal', withdrawalId, { amount_kobo: row.amount_kobo });
    return row;
  });

  // 2. Ask Paystack to send the money.
  try {
    const t = await paystack.initiateTransfer({
      amountKobo: w.amount_kobo, recipientCode: w.recipient_code, reference: w.reference, reason: 'TaskPay withdrawal',
    });
    return applyTransferStatus(withdrawalId, t.status, t.transferCode);
  } catch (err) {
    // We don't know for sure whether Paystack created it, so we DON'T refund
    // here. "Refresh" asks Paystack and fixes the status safely.
    await db.query('UPDATE withdrawals SET failure_reason = $2 WHERE id = $1',
      [withdrawalId, `Paystack: ${err.message}. Click Refresh.`.slice(0, 300)]);
    return { result: 'error', message: err.message };
  }
}

// Asks Paystack for the latest status. If Paystack never received it,
// the withdrawal goes back to "pending" so it can be approved again.
async function refreshWithdrawal(adminId, withdrawalId) {
  const { rows } = await db.query('SELECT id, status, reference FROM withdrawals WHERE id = $1', [withdrawalId]);
  const w = rows[0];
  if (!w) throw new PayoutError(404, 'Withdrawal not found.');
  if (w.status !== 'processing' && w.status !== 'approved') return { result: `already ${w.status}` };
  const t = await paystack.verifyTransfer(w.reference);
  if (!t) {
    await db.query(
      `UPDATE withdrawals SET status = 'pending', failure_reason = 'Not found at Paystack: safe to approve again.'
        WHERE id = $1 AND status IN ('approved','processing')`,
      [withdrawalId]
    );
    return { result: 'back_to_pending' };
  }
  return applyTransferStatus(withdrawalId, t.status, t.transferCode, t.reason);
}

async function rejectWithdrawal(adminId, withdrawalId, reason) {
  const why = String(reason || '').trim().slice(0, 300) || 'Rejected by admin';
  return db.withTransaction(async (client) => {
    const { rows } = await client.query(
      `UPDATE withdrawals SET status = 'rejected', failure_reason = $2, reviewed_by = $3, reviewed_at = now()
        WHERE id = $1 AND status = 'pending' RETURNING user_id, amount_kobo`,
      [withdrawalId, why, adminId]
    );
    if (!rows[0]) throw new PayoutError(409, 'Only pending withdrawals can be rejected.');
    await client.query(
      `INSERT INTO ledger_entries (user_id, amount_kobo, entry_type, withdrawal_id)
       VALUES ($1, $2, 'withdrawal_refund', $3)`,
      [rows[0].user_id, rows[0].amount_kobo, withdrawalId]
    );
    await logAdmin(client, adminId, 'withdrawal.reject', 'withdrawal', withdrawalId, { reason: why });
    return { result: 'rejected_refunded' };
  });
}

// ---------------------------------------------------------------------
// Paystack webhook events
// ---------------------------------------------------------------------
async function handlePaystackEvent(event) {
  const type = event && event.event;
  if (!['transfer.success', 'transfer.failed', 'transfer.reversed'].includes(type)) return { result: 'ignored' };
  const reference = event.data && event.data.reference;
  const { rows } = await db.query('SELECT id FROM withdrawals WHERE reference = $1', [reference]);
  if (!rows[0]) return { result: 'unknown_reference' };
  const status = type.split('.')[1];
  return applyTransferStatus(rows[0].id, status, event.data.transfer_code,
    event.data.reason || event.data.gateway_response);
}

module.exports = {
  PayoutError, MAX_BANK_ACCOUNTS, logAdmin,
  getBankAccount, lookupAccount, saveBankAccount,
  requestWithdrawal, listUserWithdrawals,
  approveWithdrawal, refreshWithdrawal, rejectWithdrawal, markPaid, markFailed, handlePaystackEvent,
};
