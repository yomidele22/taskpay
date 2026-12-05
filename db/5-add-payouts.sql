-- =====================================================================
-- TaskPay update for withdrawals + admin dashboard.
-- Run ONCE in the Supabase SQL Editor (after 4-add-auth.sql).
-- Safe to run again: it skips anything that already exists.
-- =====================================================================
BEGIN;

-- Every admin action (approve, reject, ban, adjust balance, change setting)
-- is recorded here, so you always know who did what and when.
CREATE TABLE IF NOT EXISTS admin_actions (
  id           BIGSERIAL PRIMARY KEY,
  admin_id     BIGINT NOT NULL REFERENCES users(id),
  action       TEXT   NOT NULL,       -- e.g. 'withdrawal.approve'
  target_type  TEXT,                  -- 'withdrawal', 'user', 'setting'
  target_id    TEXT,
  details      JSONB,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS admin_actions_created_idx ON admin_actions(created_at DESC);

ALTER TABLE admin_actions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON admin_actions FROM anon, authenticated;
REVOKE ALL ON SEQUENCE admin_actions_id_seq FROM anon, authenticated;

-- Admin "off switch" for withdrawals (e.g. if you suspect fraud).
INSERT INTO app_settings (key, value) VALUES ('withdrawals_enabled', 'true')
ON CONFLICT (key) DO NOTHING;

COMMIT;
