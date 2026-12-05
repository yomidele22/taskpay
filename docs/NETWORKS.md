# Apply to the task networks and connect their postbacks

Apply **after** your site is live on Vercel with the Privacy Policy and Terms filled in. Networks check the site.

## What to say in applications (be honest)
- **Site:** your live URL. "A rewards website for adult users in Nigeria. Users complete surveys/offers and are paid in naira to Nigerian bank accounts."
- **Traffic:** where users will come from (e.g. WhatsApp/Telegram communities, Twitter/X, TikTok, friends), and a realistic number (e.g. "starting with 100–500 users/month").
- **Fraud controls:** "One account per device and per bank account, VPN blocking, 3-day hold on earnings, manual withdrawal review, reversals handled automatically."
- Never buy fake traffic and never promise numbers you can't deliver. Networks close accounts for that.

---

## 1. CPX Research (surveys)
1. Sign up as a **publisher** at cpx-research.com → **Publisher login / Sign up**.
2. Create a new **App** (type: Website). Name: TaskPay. URL: your live site.
3. **Currency settings** in the app: currency name `Naira`, and set the conversion so the amount shown is close to what users really get:
   `your rate × 0.6`. Example: ₦1,550 per $1 × 60% ≈ **930** per $1. (TaskPay credits from the USD amount; this only changes what the wall displays.)
4. **Security**: turn on the **secure hash** and copy it.
5. From the app's **INFO** tab copy the **App ID**.
6. **Postback Settings**: set the main postback URL to (one line):
   ```
   https://YOUR-SITE/postback/cpx?status={status}&trans_id={trans_id}&user_id={user_id}&amount_usd={amount_usd}&offer_id={offer_id}&ip={ip_click}&hash={secure_hash}
   ```
   Check the macro names against the list on that CPX page. If CPX names one differently (e.g. `{ip_click}`), use CPX's name but keep **our** names on the left (`ip=`, `hash=` …).
7. Vercel → Environment Variables: `CPX_APP_ID` and `CPX_SECURE_HASH` → Redeploy.
8. **Test:** use CPX's postback test tool if your dashboard has one, with `user_id` = your TaskPay user ID. Then Admin → **Postbacks** should show `credited`, and your dashboard shows the money **On hold**.

## 2. AdGate Media (offers, apps, games)
1. Sign up at **dash.adgatemedia.com/account/signup** (approval is manual and may take days).
2. After approval: **Monetization Tools → AdGate Rewards → Create AdGate Rewards Wall**.
   - Currency name: `Naira`, conversion rate: as above (≈ 930 per $1 at ₦1,550/$).
   - Wall URL: your Earn page.
3. Copy the **wall code**: the part after `wall.adgaterewards.com/` → Vercel `ADGATE_WALL_CODE`.
4. Make up a long password for `ADGATE_POSTBACK_KEY` (letters + numbers, 32+ characters). To generate one, run:
   `node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"`
5. **Postbacks** page → postback URL (one line, put your key in):
   ```
   https://YOUR-SITE/postback/adgate?key=YOUR_ADGATE_POSTBACK_KEY&state={state}&conversion_id={conversion_id}&user_id={s1}&amount_usd={payout}&offer_name={offer_name}&ip={session_ip}
   ```
   `{state}` matters: without it AdGate never tells you about reversals.
6. **IP whitelist**: set `ADGATE_ALLOWED_IPS` in Vercel to AdGate's server IPs (listed on their Postback Information page; at the time of writing):
   ```
   52.42.57.125,54.186.70.83,52.39.181.185,54.190.14.75,52.11.36.128,54.191.9.88,3.21.111.51,3.135.140.42,3.133.245.65
   ```
   Re-check that page before launch in case they change.
7. **Test:** turn on **Test Mode** in the wall settings (creates an offer that converts immediately), complete it while logged in as yourself, then check Admin → Postbacks.

## 3. BitLabs (surveys + games/offers): good backup
1. Go to **bitlabs.ai** → **Get started / Sign up** and create a **Dashboard** account. Their team usually contacts you after sign-up to help set it up.
2. In the dashboard, finish your **company/payment details**, then create a new **App** (platform: Web). Name: TaskPay, URL: your live site.
3. Turn on **Surveys** and, under **Games and Offers**, the Offers tab.
4. Set your currency to Naira with the same conversion idea as above (≈ 930 per $1).
5. Copy the **App Token** and the **App Secret** from the app's implementation section. Don't paste them in chat; you'll put them in Vercel.
6. Send me "BitLabs approved". I'll add `src/networks/bitlabs.js` (their wall is `https://web.bitlabs.ai/?uid=USER_ID&token=APP_TOKEN`) and give you the exact callback URL to paste in their dashboard.

## 4. Torox (formerly OfferToro): offers, apps, games
1. Go to **torox.io** → choose the **Publisher** sign-up (not "user" or "advertiser").
2. Add your site as a new **App/Placement** (type: Website), with your live URL and the same currency settings.
3. Wait for approval, then copy the **App ID** and **Secret Key** from the placement's integration page.
4. Send me "Torox approved" and I'll add its file and postback URL, like the others.

## Order to apply
Apply to all four in the same week. You only need **one survey network and one offers network** approved to launch:
- Surveys: **CPX Research**, or **BitLabs** if CPX says no.
- Offers: **AdGate Media**, or **Torox** if AdGate says no.

Tip: if one rejects you, ask politely what they need (more content, more traffic, a business email on your own domain) and re-apply later.

## When something goes wrong
Admin → **Postbacks** shows every request:
- `bad_signature`: wrong `CPX_SECURE_HASH` / `ADGATE_POSTBACK_KEY`, or AdGate IP not in the list.
- `unknown_user`: the user ID in the postback isn't a TaskPay user (check the `{user_id}`/`{s1}` macro).
- `bad_request: …`: a value is missing; compare your postback URL with the template above.
- `ignored: state "pending"`: normal. AdGate sends `approved` later.
