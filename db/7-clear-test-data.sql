-- =====================================================================
-- DANGER: deletes ALL users, balances, postbacks, withdrawals and logs.
-- Keeps the tables, the networks list and your settings.
--
-- Use it ONLY before launch, to remove test data (test users, fake
-- postbacks, test withdrawals). NEVER run it after real users join.
--
-- After running: sign up again on your site, then run 6-make-me-admin.sql.
-- =====================================================================
BEGIN;

TRUNCATE TABLE
  admin_actions,
  ledger_entries,
  withdrawals,
  bank_accounts,
  network_transactions,
  postback_log,
  rate_limit_hits,
  user_devices,
  auth_tokens,
  sessions,
  users
RESTART IDENTITY CASCADE;

-- Put settings the tests may have changed back to normal.
UPDATE app_settings SET value = 'true',   updated_at = now() WHERE key = 'withdrawals_enabled';
UPDATE app_settings SET value = '100000', updated_at = now() WHERE key = 'min_withdrawal_kobo';
UPDATE networks SET enabled = true;

COMMIT;

-- Check: every number below should be 0.
SELECT (SELECT count(*) FROM users)                AS users,
       (SELECT count(*) FROM ledger_entries)       AS ledger_rows,
       (SELECT count(*) FROM network_transactions) AS tasks,
       (SELECT count(*) FROM withdrawals)          AS withdrawals,
       (SELECT count(*) FROM postback_log)         AS postbacks;
