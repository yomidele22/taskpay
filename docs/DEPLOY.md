# Put TaskPay online (GitHub + Vercel)

You need: the project folder with a working `.env`, a free GitHub account, and a Vercel account.

## 1. Upload the code to a PRIVATE GitHub repo
1. Install **GitHub Desktop** (desktop.github.com) and sign in.
2. **File → Add local repository →** choose your `taskpay` folder. If it says "not a git repository", click **create a repository**.
3. Check the file list on the left: **`.env` must NOT appear** (`.gitignore` hides it). If it appears, stop and tell me.
4. Write "first version" in the Summary box → **Commit to main** → **Publish repository**. Keep **"Keep this code private" ticked.**

## 2. Import it into Vercel
1. vercel.com → **Add New → Project** → choose the `taskpay` repo → **Import**.
2. Leave Framework / Build settings as they are (Vercel detects Express by itself).
3. Open **Environment Variables** and add every line from your `.env` **except** `PORT` and `DATABASE_URL_TEST`.
   - Set `BASE_URL` to your Vercel address, e.g. `https://taskpay-xyz.vercel.app` (no slash at the end). You can fix it after the first deploy.
4. Click **Deploy** and wait about a minute.

## 3. Check it works
- `https://YOUR-APP.vercel.app/health` → `{"ok":true}`
- Sign up, log in, open Earn and Withdraw.

## 4. Make yourself admin
Sign up on the live site with your email, then in Supabase → SQL Editor run `db/6-make-me-admin.sql` with your email. Log out and in again. "Admin dashboard" appears on your dashboard.

## 5. Webhook + postback URLs (after deploy)
| Where | URL |
|---|---|
| Paystack → Settings → API Keys & Webhooks → **Test** Webhook URL | `https://YOUR-APP.vercel.app/webhooks/paystack` |
| CPX postback | see `docs/NETWORKS.md` |
| AdGate postback | see `docs/NETWORKS.md` |

## Updating the site later
Change files → GitHub Desktop → Commit → **Push origin**. Vercel redeploys automatically.
If you change Environment Variables in Vercel, click **Deployments → ⋯ → Redeploy** so they take effect.

## Notes
- Vercel's free Hobby plan is for non-commercial use only. Move to Pro before you launch to the public.
- Vercel gives you HTTPS automatically (the padlock), including on a custom domain.
