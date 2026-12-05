-- =====================================================================
-- Supabase security lock-down. Run this RIGHT AFTER schema.sql.
--
-- Why: Supabase automatically puts every table in the "public" schema on
-- a web API that anyone with your project's public (anon) key can call.
-- TaskPay never uses that API. Only our server touches the database,
-- using the private connection string. So we switch that door off:
--   1. Row Level Security ON with no rules = the API can see nothing
--   2. Remove all API permissions from the anon/authenticated roles
-- Our server connects as "postgres", which is not affected.
-- =====================================================================

BEGIN;

ALTER TABLE users                ENABLE ROW LEVEL SECURITY;
ALTER TABLE sessions             ENABLE ROW LEVEL SECURITY;
ALTER TABLE auth_tokens          ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_devices         ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_settings         ENABLE ROW LEVEL SECURITY;
ALTER TABLE networks             ENABLE ROW LEVEL SECURITY;
ALTER TABLE postback_log         ENABLE ROW LEVEL SECURITY;
ALTER TABLE network_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE bank_accounts        ENABLE ROW LEVEL SECURITY;
ALTER TABLE withdrawals          ENABLE ROW LEVEL SECURITY;
ALTER TABLE ledger_entries       ENABLE ROW LEVEL SECURITY;
ALTER TABLE rate_limit_hits      ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin_actions        ENABLE ROW LEVEL SECURITY;

-- Views ignore Row Level Security unless told otherwise.
ALTER VIEW user_balances SET (security_invoker = true);

REVOKE ALL ON ALL TABLES    IN SCHEMA public FROM anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;
REVOKE EXECUTE ON FUNCTION ledger_no_changes() FROM PUBLIC, anon, authenticated;

-- Tables created later in this schema also start with no API access.
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES    FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;

COMMIT;
