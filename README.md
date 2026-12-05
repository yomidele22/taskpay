# TaskPay

Task-rewards site for Nigerian users: people complete surveys and offers from task networks,
the networks pay TaskPay, and TaskPay credits users 60% in naira (kobo), held 3 days, then
withdrawable to Nigerian bank accounts via Paystack.
Stack: Node.js + Express on **Vercel**, Postgres on **Supabase**, **Paystack**, **Brevo**.

## Vercel
`vercel.json` defines one public service, `app` (this Express app), with a catch-all route. `scripts/` are local
testing tools and are not deployed as a service.

## Guides
- `docs/DEPLOY.md`: put it online (GitHub + Vercel)
- `docs/NETWORKS.md`: apply to CPX Research + AdGate Media and connect postbacks
- `docs/LAUNCH-CHECKLIST.md`: CAC, NDPA privacy, HTTPS, Paystack test mode, security

## Database files (`db/`): run in Supabase → SQL Editor
| File | When |
|---|---|
| `1-setup.sql` | Fresh database: everything in one go |
| `2-check.sql` | Any time: every column should say **true** |
| `3-reset-DEV-ONLY.sql` | **Deletes everything.** Only to wipe test data before launch |
| `4-add-auth.sql` | Only if you ran an older `1-setup.sql` (adds rate limits) |
| `5-add-payouts.sql` | Only if you ran an older `1-setup.sql` (adds admin log + withdrawals switch) |
| `6-make-me-admin.sql` | After signing up: makes your account admin |
| `7-clear-test-data.sql` | **Deletes all users and money records** but keeps tables and settings. Only before launch |

## What's in the code
- `src/services/ledger.js`: every money movement (credit, reversal, balance). Balance = sum of rows.
- `src/networks/`: CPX + AdGate signature checks and postback reading
- `src/services/postback.js`: `/postback/cpx`, `/postback/adgate`
- `src/services/auth.js`: signup, login, sessions, email verify, password reset
- `src/services/payouts.js` + `paystack.js`: bank accounts, withdrawals (row-locked), admin approval, Paystack transfers, webhooks
- `src/services/admin.js`: admin dashboard numbers and controls
- `src/services/vpn.js`: VPN/proxy check (proxycheck.io)
- `public/`: pages: home, signup, login, forgot, reset, dashboard, earn, withdraw, admin, privacy, terms

## Run on your computer
1. Install **Node.js 22 LTS** or newer.
2. In the `taskpay` folder: `npm install`
3. Copy `.env.example` to `.env` and fill it in.
4. `npm test` → `pass 48`, `fail 0` (database tests need `DATABASE_URL_TEST`)
5. `npm run dev` → http://localhost:3000

## Fake postbacks (second terminal, while `npm run dev` runs)
```
npm run create-test-user
npm run fake-postback -- cpx credit ID TEST-001 0.80
npm run fake-postback -- cpx reverse ID TEST-001 0.80
```

## Rules this code follows
- Money is whole numbers (kobo) and never decimals. Every movement is a ledger row; rows are never edited.
- No pay-to-join, no activation fees, no multi-level referrals. Referral bonus: small, one level, paid from TaskPay's share, only for the friend's real tasks in their first 30 days.
- One account per device, one bank account per user, 3-day hold, manual withdrawal review.
