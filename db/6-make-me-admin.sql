-- =====================================================================
-- Makes YOUR account an admin. Sign up on the site first, then run this
-- in the Supabase SQL Editor with your own email in place of the example.
-- =====================================================================
UPDATE users SET is_admin = true WHERE email = lower('your-email@example.com')
RETURNING id, email, is_admin;
-- You should see one row with is_admin = true. If you see none, check the email.
