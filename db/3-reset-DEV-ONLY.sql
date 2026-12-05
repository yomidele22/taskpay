-- =====================================================================
-- DANGER: deletes ALL TaskPay tables and data. DEVELOPMENT ONLY.
-- Use it once before launch to wipe test users and fake postbacks,
-- then run schema.sql and supabase-security.sql again.
-- Never run this after real users have joined.
-- =====================================================================
BEGIN;
DROP VIEW  IF EXISTS user_balances;
DROP TABLE IF EXISTS admin_actions, ledger_entries, withdrawals, bank_accounts,
                     network_transactions, postback_log, networks,
                     app_settings, user_devices, auth_tokens, sessions, users,
                     rate_limit_hits CASCADE;
DROP FUNCTION IF EXISTS ledger_no_changes();
COMMIT;
