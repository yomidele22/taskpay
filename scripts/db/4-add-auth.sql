-- =====================================================================
-- TaskPay update for the signup/login piece.
-- Run ONCE in the Supabase SQL Editor (after 1-setup.sql).
-- Safe to run again: it skips anything that already exists.
-- =====================================================================
BEGIN;

-- Counts attempts (logins, signups, emails) so we can slow down attackers.
CREATE TABLE IF NOT EXISTS rate_limit_hits (
  id          BIGSERIAL PRIMARY KEY,
  bucket      TEXT NOT NULL,                      -- e.g. 'login:email:ade@gmail.com'
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS rate_limit_hits_bucket_idx ON rate_limit_hits(bucket, created_at);

-- Same lock-down as every other table: no access through Supabase's public API.
ALTER TABLE rate_limit_hits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON rate_limit_hits FROM anon, authenticated;
REVOKE ALL ON SEQUENCE rate_limit_hits_id_seq FROM anon, authenticated;

COMMIT;
