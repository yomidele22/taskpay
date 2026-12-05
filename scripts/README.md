# TaskPay

Task-rewards site: users complete offers/surveys, networks pay us, we credit
users 60% in naira (kobo), held for 3 days, then withdrawable.
Stack: Node.js + Express on **Vercel**, Postgres on **Supabase**, Paystack.

## Built so far
- `db/schema.sql`: all tables (ledger, withdrawals, networks, users)
- `db/supabase-security.sql`: blocks Supabase's public API from every table
- `db/1-setup.sql`: run once in Supabase (schema + security together)
- `db/2-check.sql`: confirms setup worked
- `db/3-reset-DEV-ONLY.sql`: wipes everything (development only)
- `db/4-add-auth.sql`: adds the rate-limit table (only if you ran an older 1-setup.sql)
- `src/services/ledger.js`: credit, reverse, balance (the ONLY place money moves)
- `src/networks/`: CPX + AdGate signature checks and postback reading
- `src/services/postback.js`: `/postback/cpx` and `/postback/adgate`
- `src/services/auth.js` + `src/routes/auth.js`: signup, login, logout, email verify, password reset
- `public/`: home, signup, login, forgot, reset, dashboard pages
- `src/index.js`: the app (runs locally, and Vercel picks it up automatically)
- `tests/`: automatic checks

## 1. Database (Supabase)
1. Create a new project named `taskpay`. Save the database password somewhere safe.
2. SQL Editor → New query → paste `db/1-setup.sql` → Run.
3. New query → paste `db/2-check.sql` → Run → every column says true.
4. Connect (top bar) → copy the **Transaction pooler** string into `.env`
   as `DATABASE_URL` and `DATABASE_URL_TEST` (put your real password in it).

## 2. Run on your computer
1. Install **Node.js 22 LTS** (or newer) from nodejs.org.
2. Open this folder in VS Code → Terminal → New Terminal.
3. `npm install`
4. Copy `.env.example` to `.env` and fill it in.
5. `npm test` should show `pass 29`.
6. `npm run dev` → open http://localhost:3000/health → `{"ok":true}`

## 3. Fake postbacks (second terminal, while `npm run dev` runs)
```
npm run create-test-user
npm run fake-postback -- cpx credit 1 TEST-001 0.80
npm run fake-postback -- cpx credit 1 TEST-001 0.80     (same again: "duplicate")
npm run fake-postback -- cpx reverse 1 TEST-001 0.80    (money taken back)
```

## 4. Put it online (Vercel)
1. Upload this folder to a **private** GitHub repo (`.env` is ignored automatically).
2. vercel.com/new → import the repo. No build settings needed.
3. Settings → Environment Variables → add everything from your `.env`
   except `PORT`, `BASE_URL` and `DATABASE_URL_TEST`.
4. Deploy, then open `https://YOUR-APP.vercel.app/health`.
