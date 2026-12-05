-- ============================================================
-- TaskPay: COMPLETE SETUP. Paste this whole file into the
-- Supabase SQL Editor and click Run, ONE time only.
-- (It is schema.sql + supabase-security.sql together.)
-- ============================================================

-- =====================================================================
-- TaskPay database schema  (Postgres 14+)
-- Rule: ALL money is stored as whole numbers (BIGINT).
--   Naira amounts  -> kobo        (₦1.00 = 100 kobo)
--   Network payouts in USD -> micro-dollars ($1.00 = 1,000,000)
-- Rule: a user's balance is NEVER stored. It is always the SUM of
--   their rows in ledger_entries.
-- =====================================================================

BEGIN;

-- ---------------------------------------------------------------------
-- 1. USERS
-- ---------------------------------------------------------------------
CREATE TABLE users (
  id                 BIGSERIAL PRIMARY KEY,
  email              TEXT NOT NULL UNIQUE,          -- always saved in lowercase
  password_hash      TEXT NOT NULL,                 -- bcrypt hash, never the real password
  email_verified_at  TIMESTAMPTZ,
  phone              TEXT UNIQUE,                   -- one account per phone (added later)
  phone_verified_at  TIMESTAMPTZ,
  status             TEXT NOT NULL DEFAULT 'active'
                     CHECK (status IN ('active','suspended','banned')),
  is_admin           BOOLEAN NOT NULL DEFAULT FALSE,
  referral_code      TEXT NOT NULL UNIQUE,          -- short code this user shares
  referred_by        BIGINT REFERENCES users(id),   -- who invited them (optional)
  signup_ip          INET,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Login sessions. We store a HASH of the cookie token, not the token.
CREATE TABLE sessions (
  token_hash  TEXT PRIMARY KEY,
  user_id     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ip          INET,
  user_agent  TEXT,
  expires_at  TIMESTAMPTZ NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX sessions_user_idx ON sessions(user_id);

-- One-time codes: email verification links, password resets, phone OTPs.
CREATE TABLE auth_tokens (
  id          BIGSERIAL PRIMARY KEY,
  user_id     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose     TEXT NOT NULL CHECK (purpose IN ('verify_email','reset_password','verify_phone')),
  token_hash  TEXT NOT NULL,
  attempts    INT  NOT NULL DEFAULT 0,             -- wrong guesses (for OTPs)
  expires_at  TIMESTAMPTZ NOT NULL,
  used_at     TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX auth_tokens_user_idx ON auth_tokens(user_id, purpose);

-- Devices seen per user (anti-fraud: one account per device).
CREATE TABLE user_devices (
  id           BIGSERIAL PRIMARY KEY,
  user_id      BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_hash  TEXT NOT NULL,                      -- fingerprint hash from the browser
  first_ip     INET,
  last_ip      INET,
  first_seen   TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, device_hash)
);
CREATE INDEX user_devices_hash_idx ON user_devices(device_hash);

-- ---------------------------------------------------------------------
-- 2. SETTINGS (values the admin can change without redeploying)
-- ---------------------------------------------------------------------
CREATE TABLE app_settings (
  key         TEXT PRIMARY KEY,
  value       TEXT NOT NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------
-- 3. NETWORKS (CPX Research, AdGate, ...)
-- Secrets (postback keys) live in the .env file, NOT here.
-- ---------------------------------------------------------------------
CREATE TABLE networks (
  id               SERIAL PRIMARY KEY,
  slug             TEXT NOT NULL UNIQUE,            -- used in the URL: /postback/cpx
  name             TEXT NOT NULL,
  user_share_bps   INT  NOT NULL DEFAULT 6000       -- 6000 basis points = 60% to the user
                   CHECK (user_share_bps BETWEEN 0 AND 10000),
  hold_days        INT  NOT NULL DEFAULT 3 CHECK (hold_days >= 0),
  enabled          BOOLEAN NOT NULL DEFAULT TRUE,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Every postback request we receive, valid or not (for debugging and disputes).
CREATE TABLE postback_log (
  id            BIGSERIAL PRIMARY KEY,
  network_id    INT REFERENCES networks(id),
  ip            INET,
  method        TEXT,
  query         JSONB,
  body          JSONB,
  signature_ok  BOOLEAN,
  result        TEXT,          -- e.g. 'credited', 'duplicate', 'bad_signature', 'reversed'
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX postback_log_created_idx ON postback_log(created_at DESC);

-- One row per completed task the network told us about.
CREATE TABLE network_transactions (
  id                  BIGSERIAL PRIMARY KEY,
  network_id          INT    NOT NULL REFERENCES networks(id),
  external_txn_id     TEXT   NOT NULL,               -- the network's own transaction ID
  user_id             BIGINT NOT NULL REFERENCES users(id),
  offer_name          TEXT,
  revenue_usd_micros  BIGINT NOT NULL CHECK (revenue_usd_micros >= 0),  -- what the network pays YOU
  fx_kobo_per_usd     BIGINT NOT NULL CHECK (fx_kobo_per_usd > 0),      -- exchange rate used
  gross_kobo          BIGINT NOT NULL CHECK (gross_kobo >= 0),          -- revenue in naira
  user_kobo           BIGINT NOT NULL CHECK (user_kobo >= 0),           -- user's 60%
  status              TEXT   NOT NULL DEFAULT 'credited'
                      CHECK (status IN ('credited','reversed')),
  reversed_at         TIMESTAMPTZ,
  user_ip             INET,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- THE duplicate guard: the same network can never send the same txn twice.
  UNIQUE (network_id, external_txn_id)
);
CREATE INDEX network_txn_user_idx ON network_transactions(user_id);

-- ---------------------------------------------------------------------
-- 4. WITHDRAWALS
-- ---------------------------------------------------------------------
CREATE TABLE bank_accounts (
  id              BIGSERIAL PRIMARY KEY,
  user_id         BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  bank_code       TEXT NOT NULL,          -- Paystack bank code, e.g. '058'
  bank_name       TEXT NOT NULL,
  account_number  TEXT NOT NULL,
  account_name    TEXT NOT NULL,          -- name returned by Paystack "resolve account"
  recipient_code  TEXT,                   -- Paystack transfer recipient (RCP_xxx)
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- anti-fraud: one bank account can belong to only one user
  UNIQUE (bank_code, account_number)
);
CREATE INDEX bank_accounts_user_idx ON bank_accounts(user_id);

CREATE TABLE withdrawals (
  id                  BIGSERIAL PRIMARY KEY,
  user_id             BIGINT NOT NULL REFERENCES users(id),
  bank_account_id     BIGINT NOT NULL REFERENCES bank_accounts(id),
  amount_kobo         BIGINT NOT NULL CHECK (amount_kobo > 0),
  status              TEXT   NOT NULL DEFAULT 'pending'
                      CHECK (status IN ('pending','approved','processing','paid','failed','rejected')),
  reference           TEXT   NOT NULL UNIQUE,      -- our unique ref sent to Paystack
  paystack_transfer_code TEXT,
  failure_reason      TEXT,
  reviewed_by         BIGINT REFERENCES users(id),
  reviewed_at         TIMESTAMPTZ,
  paid_at             TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- A user can have only ONE open withdrawal at a time.
CREATE UNIQUE INDEX withdrawals_one_open_per_user
  ON withdrawals(user_id) WHERE status IN ('pending','approved','processing');

-- ---------------------------------------------------------------------
-- 5. THE LEDGER  (the heart of the money system)
-- Every money movement is one row. Positive = money in, negative = money out.
-- available_at = when this row can be spent (rewards: now + 3 days).
-- ---------------------------------------------------------------------
CREATE TABLE ledger_entries (
  id               BIGSERIAL PRIMARY KEY,
  user_id          BIGINT NOT NULL REFERENCES users(id),
  amount_kobo      BIGINT NOT NULL CHECK (amount_kobo <> 0),
  entry_type       TEXT   NOT NULL CHECK (entry_type IN (
                     'task_reward',        -- + user completed a task
                     'task_reversal',      -- - network took it back
                     'referral_bonus',     -- + small bonus from a referred user's real task
                     'referral_reversal',  -- - that task was reversed
                     'withdrawal',         -- - money sent out (reserved when requested)
                     'withdrawal_refund',  -- + withdrawal rejected or failed, money returned
                     'admin_adjustment'    -- +/- manual fix by admin (note required)
                   )),
  available_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  network_txn_id   BIGINT REFERENCES network_transactions(id),
  withdrawal_id    BIGINT REFERENCES withdrawals(id),
  note             TEXT,
  created_by       BIGINT REFERENCES users(id),     -- admin who made an adjustment
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),

  -- Each kind of row must point at the thing that caused it.
  CHECK (entry_type NOT IN ('task_reward','task_reversal','referral_bonus','referral_reversal')
         OR network_txn_id IS NOT NULL),
  CHECK (entry_type NOT IN ('withdrawal','withdrawal_refund') OR withdrawal_id IS NOT NULL),
  CHECK (entry_type <> 'admin_adjustment' OR note IS NOT NULL),
  -- Signs must make sense.
  CHECK (entry_type NOT IN ('task_reward','referral_bonus','withdrawal_refund') OR amount_kobo > 0),
  CHECK (entry_type NOT IN ('task_reversal','referral_reversal','withdrawal') OR amount_kobo < 0)
);

-- Safety nets: the same event can never be booked twice.
CREATE UNIQUE INDEX ledger_once_per_txn
  ON ledger_entries(network_txn_id, entry_type) WHERE network_txn_id IS NOT NULL;
CREATE UNIQUE INDEX ledger_once_per_withdrawal
  ON ledger_entries(withdrawal_id, entry_type) WHERE withdrawal_id IS NOT NULL;
CREATE INDEX ledger_user_idx ON ledger_entries(user_id, available_at);

-- Ledger rows are never edited or deleted. Mistakes are fixed with a new row.
CREATE FUNCTION ledger_no_changes() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'ledger_entries is append-only: add a correcting row instead';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER ledger_entries_no_update
  BEFORE UPDATE OR DELETE ON ledger_entries
  FOR EACH ROW EXECUTE FUNCTION ledger_no_changes();

-- ---------------------------------------------------------------------
-- 6. HANDY VIEW: each user's balances, worked out from the ledger
--   available = can withdraw now
--   pending   = still inside the 3-day hold
-- ---------------------------------------------------------------------
CREATE VIEW user_balances AS
SELECT
  u.id AS user_id,
  COALESCE(SUM(l.amount_kobo) FILTER (WHERE l.available_at <= now()), 0) AS available_kobo,
  COALESCE(SUM(l.amount_kobo) FILTER (WHERE l.available_at >  now()), 0) AS pending_kobo,
  COALESCE(SUM(l.amount_kobo), 0)                                         AS total_kobo
FROM users u
LEFT JOIN ledger_entries l ON l.user_id = u.id
GROUP BY u.id;

-- ---------------------------------------------------------------------
-- 6b. RATE LIMITS (login / signup / email attempts)
-- ---------------------------------------------------------------------
CREATE TABLE rate_limit_hits (
  id          BIGSERIAL PRIMARY KEY,
  bucket      TEXT NOT NULL,                      -- e.g. 'login:email:ade@gmail.com'
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX rate_limit_hits_bucket_idx ON rate_limit_hits(bucket, created_at);

-- ---------------------------------------------------------------------
-- 6c. ADMIN ACTIONS LOG (who approved, rejected, banned, adjusted, changed)
-- ---------------------------------------------------------------------
CREATE TABLE admin_actions (
  id           BIGSERIAL PRIMARY KEY,
  admin_id     BIGINT NOT NULL REFERENCES users(id),
  action       TEXT   NOT NULL,
  target_type  TEXT,
  target_id    TEXT,
  details      JSONB,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX admin_actions_created_idx ON admin_actions(created_at DESC);

-- ---------------------------------------------------------------------
-- 7. STARTING DATA
-- ---------------------------------------------------------------------
INSERT INTO app_settings (key, value) VALUES
  ('fx_kobo_per_usd',          '150000'),  -- ₦1,500 per $1 — UPDATE to today's rate
  ('min_withdrawal_kobo',      '100000'),  -- ₦1,000 minimum withdrawal
  ('referral_bonus_bps',       '500'),     -- referrer gets 5% of the referred user's reward, paid from YOUR share
  ('referral_bonus_max_days',  '30'),     -- ...only for the referred user's first 30 days
  ('withdrawals_enabled',      'true');    -- admin "off switch" for withdrawals

INSERT INTO networks (slug, name) VALUES
  ('cpx',    'CPX Research'),
  ('adgate', 'AdGate Media');

COMMIT;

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
