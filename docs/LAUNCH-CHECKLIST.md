# TaskPay launch checklist

Tick each box before you open TaskPay to the public. Items marked ⚖️ are legal: get advice from a Nigerian lawyer or a licensed Data Protection Compliance Organisation (DPCO). This list is not legal advice.

## A. Business registration ⚖️
- [ ] Register the business with the **Corporate Affairs Commission (CAC)** (Business Name or Limited Company) at the CAC online portal.
- [ ] Open a **business bank account** in that name.
- [ ] Upgrade Paystack to a **Registered Business** (Compliance page → upload CAC documents). **Paystack Transfers (withdrawals) only work for Registered businesses.**
- [ ] Ask an accountant about tax registration (TIN) and record-keeping for the business.

## B. Data protection: NDPA 2023 + GAID 2025 ⚖️
- [ ] Fill in every highlighted `[PLACEHOLDER]` in `public/privacy.html` and `public/terms.html` (business name, RC/BN number, address, support email, data-protection contact, date).
- [ ] Have both pages reviewed.
- [ ] Name a person responsible for data protection and publish their email (the DPO contact in the Privacy Policy).
- [ ] Check with the NDPC (ndpc.gov.ng) or a DPCO whether TaskPay must **register as a Data Controller of Major Importance** and file annual **compliance audit returns**. The thresholds depend on how many people's data you process, so re-check as you grow.
- [ ] Write down a simple **breach plan**: who to call, how to rotate keys, and that serious breaches must be reported to the NDPC within 72 hours.
- [ ] Sign/accept data-processing terms with providers that hold user data outside Nigeria (Supabase, Vercel, Brevo, Paystack, proxycheck).

## C. HTTPS, domain, email
- [ ] Buy a domain (e.g. `.com.ng` or `.com`) and connect it in Vercel → Settings → Domains. HTTPS is automatic. Check the padlock.
- [ ] Set `BASE_URL` in Vercel to `https://yourdomain` and redeploy.
- [ ] Brevo: **authenticate the domain** (DKIM + DMARC) and send from `no-reply@yourdomain`. Gmail senders land in spam.
- [ ] Brevo → Security → Authorized IPs → **API keys: blocking deactivated** (Vercel IPs change).

## D. Paystack: test mode first
Use `sk_test_...` until every step works. Paystack test transfers always succeed, and no real money moves.
- [ ] Paystack → Settings → API Keys & Webhooks: put `sk_test_...` in Vercel as `PAYSTACK_SECRET_KEY`. Set the **Test** webhook URL to `https://yourdomain/webhooks/paystack`.
- [ ] As a test user: add a bank account (the name lookup should show a name) → request a withdrawal.
- [ ] As admin: Withdrawals → **Approve & pay** → status becomes Paid (directly or after the webhook). Check the user's history shows **Paid**.
- [ ] Try **Reject**: the user's balance comes back.
- [ ] Paystack → Preferences: **untick "Confirm transfers before sending" (OTP)**, otherwise every payout waits for an OTP.
- [ ] Switch to live: `sk_live_...` in Vercel, set the **Live** webhook URL, redeploy, and do one small real withdrawal to yourself.
- [ ] Budget for Paystack transfer fees (you pay them): ₦10 up to ₦5,000, ₦25 up to ₦50,000, ₦50 above, plus ₦50 stamp duty from ₦10,000.
- [ ] Keep your Paystack balance **at least** equal to Admin → "Owed to users (available)" + open withdrawals.

## E. Networks
- [ ] CPX and AdGate approved, IDs/keys in Vercel, postback URLs set (`docs/NETWORKS.md`).
- [ ] A test conversion from each shows `credited` in Admin → Postbacks.
- [ ] `ADGATE_ALLOWED_IPS` filled in.
- [ ] Exchange rate set in Admin → Settings (`fx_kobo_per_usd`), and a reminder to update it weekly.

## F. Security and anti-fraud
- [ ] `PROXYCHECK_API_KEY` set (free at proxycheck.io). Start with `VPN_CHECK_MODE=log` for a few days, look at Admin → Users, then switch to `block`.
- [ ] Decide on `REQUIRE_EMAIL_VERIFICATION=true` (recommended once Brevo works).
- [ ] **Phone OTP** (one account per phone): not built yet because SMS costs money (e.g. Termii). Add it before you scale or before raising withdrawal limits.
- [ ] Only you have admin. Use a strong, unique password on Supabase, Vercel, Paystack, Brevo, GitHub, with 2-factor login turned on.
- [ ] (Recommended) Set `DATABASE_CA_CERT` (Supabase SSL certificate) in Vercel.
- [ ] Review every withdrawal before approving: real task history, no ⚠ flags, account name looks real.

## G. Clean start
- [ ] Supabase → SQL Editor: run `db/3-reset-DEV-ONLY.sql`, then `db/1-setup.sql`, then `db/2-check.sql` (all **true**). This wipes test users.
- [ ] Sign up again on the live site and run `db/6-make-me-admin.sql`.
- [ ] Back up: Supabase's free plan has no automatic backups. Export the database weekly (Database → Backups, or ask me for a backup script), or move to Supabase Pro.

## H. Plans to move to when you earn
- [ ] Vercel **Pro** (the Hobby plan is non-commercial only).
- [ ] Supabase **Pro** (no pausing, daily backups) once you have real users.

## I. Final smoke test (on your phone, mobile data, VPN off)
- [ ] Sign up → Earn → complete one real survey/offer → earnings show On hold.
- [ ] Forgot password email arrives and works.
- [ ] Withdraw page shows your bank name correctly.
- [ ] `https://yourdomain/health` → `{"ok":true}`.
