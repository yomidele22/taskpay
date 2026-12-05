-- ============================================================
-- TaskPay: CHECK that setup worked. Run AFTER 1-setup.sql.
-- Safe to run as often as you like (it changes nothing).
-- Expected result: ONE row where every column says true.
-- (Run 4-add-auth.sql and 5-add-payouts.sql first if you set up before them.)
-- ============================================================
SELECT
  (SELECT count(*) FROM networks) = 2                              AS networks_ok,
  (SELECT count(*) FROM app_settings) >= 5                         AS settings_ok,
  (SELECT count(*) FROM pg_tables
     WHERE schemaname = 'public'
       AND tablename IN ('users','sessions','auth_tokens','user_devices','app_settings',
                         'networks','postback_log','network_transactions',
                         'bank_accounts','withdrawals','ledger_entries','rate_limit_hits','admin_actions')) = 13 AS tables_ok,
  (SELECT bool_and(rowsecurity) FROM pg_tables
     WHERE schemaname = 'public'
       AND tablename IN ('users','sessions','auth_tokens','user_devices','app_settings',
                         'networks','postback_log','network_transactions',
                         'bank_accounts','withdrawals','ledger_entries','rate_limit_hits','admin_actions'))  AS security_ok,
  EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'ledger_entries_no_update') AS ledger_locked_ok;
