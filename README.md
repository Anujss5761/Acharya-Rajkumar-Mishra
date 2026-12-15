# Acharya Rajkumar Mishra – website v2

Node.js + Express + PostgreSQL (Neon) rebuild of acharyarajkumarmishra.com with user accounts,
online booking with Razorpay, and an admin panel.

## What's inside

| Area | Pages |
|---|---|
| Public | Home, About (with FAQ), Services & fees, each service, Reviews, Contact |
| Users | Register / log in, dashboard, book a service (birth details saved), pay with Razorpay, bookings & payment history, profile, change password, cancel unpaid bookings, write reviews |
| Admin (`/admin`) | Dashboard (revenue this month / total, 6-month chart, bookings to schedule), bookings (filter, search, set status, schedule time, private notes, mark cash payments), payments (by status and month, totals), services & prices (add / edit / hide / delete), users (search, block, make admin), contact messages, review approval |

Security: hashed passwords (bcrypt), sessions stored in Postgres, CSRF tokens on every form,
rate-limited login/contact, Helmet security headers, Razorpay amounts set on the server and
every payment verified by signature (plus optional webhook).

```
src/
  server.js          start-up: connect Neon, create tables, seed services + admin, listen
  app.js             Express app, security, sessions, routes
  db.js              Postgres connection + table definitions (created automatically)
  models/index.js    queries for users, services, bookings, payments, messages, reviews
  routes/            public, auth, account, payments, webhook, admin
  lib/               razorpay, helpers, seed
views/               EJS templates (pages/, account/, admin/, partials/)
public/              css, js, images
scripts/             seed.js, make-admin.js
infra/render.yaml    Render Blueprint (set Blueprint Path to this file)
test/                npm test – end-to-end tests on in-memory Postgres + renders every template
```

## Deploy on Render (free)

1. **Database (Neon)** – sign up at neon.com → **New Project** (any name, region **AWS Singapore**
   or the closest to India offered) → click **Connect** → keep **Connection pooling** on →
   copy the connection string (`postgresql://…-pooler…neon.tech/neondb?sslmode=require…`).
   It already contains the password – paste it as it is. Tables are created automatically on first start.
2. **Render** – New → Blueprint → pick this repo and the `v2-node` branch. In **Blueprint Path**
   enter `infra/render.yaml` (Render looks at the repo root unless told otherwise).
   Fill in the environment values it asks for:
   - `DATABASE_URL` – the Neon connection string from step 1
   - `RAZORPAY_KEY_SECRET` – Razorpay Dashboard → Account & Settings → API Keys
   - `ADMIN_EMAIL`, `ADMIN_PASSWORD` – the admin login (8+ characters)
   - `RAZORPAY_WEBHOOK_SECRET` – optional, see step 5
3. Open the Render URL → log in with the admin email → **Admin → Services & prices** and set fees
   (₹0 = "fee on request", booked without online payment).
4. **Test** a small real payment as a normal user, then check it appears under Admin → Payments.
5. **Webhook (recommended)** – Razorpay Dashboard → Webhooks → add
   `https://YOUR-DOMAIN/api/payments/webhook`, events `payment.captured` and `order.paid`,
   choose a secret and put the same value in `RAZORPAY_WEBHOOK_SECRET`.
6. **Domain** – Render → Settings → Custom Domains → add `acharyarajkumarmishra.com`, then
   update the DNS records at your domain registrar as Render shows (this replaces GitHub Pages).

Free Render services sleep after 15 minutes without visitors; the first visit after that takes
~30–50 seconds. The Starter plan avoids this.

## Chat & calls

Each paid or confirmed booking gets a private chat between the client and Acharya ji
(text, photos, PDFs, read ticks). Acharya ji can start a **voice or video call** from the chat or
the booking page; the client's website/app rings wherever they are on the site. Calls are logged
in the chat ("Video call · 12:34", "Missed voice call"). Chat closes for the client when the
booking is completed or cancelled (they can still read it). New messages show a badge, a sound
and a pop-up; admins can also allow desktop notifications.

**Call relay (TURN) – needed for calls on mobile data.** Calls connect directly on most Wi-Fi,
but Jio/Airtel mobile networks usually need a relay. Set **one** of these on Render → Environment:

- **Metered (free tier):** sign up at metered.ca → TURN Server → copy the "credentials" API URL
  shown there, e.g. `https://yourapp.metered.live/api/v1/turn/credentials?apiKey=abc123`.
  Set `METERED_DOMAIN` = `yourapp.metered.live` and `METERED_API_KEY` = `abc123`.
- **Cloudflare:** dash.cloudflare.com → Realtime → TURN → Create key. Set
  `CLOUDFLARE_TURN_KEY_ID` and `CLOUDFLARE_TURN_API_TOKEN`.
- **Any TURN server:** `TURN_URLS` (comma-separated), `TURN_USERNAME`, `TURN_CREDENTIAL`.

The keys stay on the server; browsers only get short-lived credentials from `/api/ice`.
Keep the free Render plan in mind: the server sleeps after 15 minutes without visitors, and a
sleeping server can't ring the client. Open the admin panel a minute before a scheduled call.

## WhatsApp alerts & app notifications

**WhatsApp:** every new booking (name, phone, birth details, consultation types, fee, preferred
mode, problem, link) and every payment is sent to Acharya ji's WhatsApp through Meta's official
**WhatsApp Cloud API**. The step-by-step setup (app, recipient, `website_alert` template, permanent
token) is on **Admin → Notifications**; then set `WA_CLOUD_TOKEN`, `WA_PHONE_NUMBER_ID` and
`WA_ADMIN_TO` on Render and press *Send test message*. Meta's free test number can message up to
5 verified numbers. (CallMeBot also works when its sign-up is open: `CALLMEBOT_PHONE`, `CALLMEBOT_APIKEY`.)

**App notifications (web push)** – pop-ups even when the app is closed:
- Admins: new bookings, payments, client messages (turn on in Admin → Notifications, per device)
- Clients: Acharya ji's messages, incoming calls ("Acharya ji is calling – tap to answer"),
  missed calls, booking confirmed / time fixed / completed (turn on from My account, or the prompt)

Nothing to configure – the security keys are created automatically and stored in the database.
Works in Chrome/Edge/Firefox on Android and computers and inside the Android app; on iPhone
only after "Add to Home Screen" (iOS 16.4+).

## Android app

The site is an installable web app (manifest, icons, offline page). To publish it on the
Play Store as an Android app, follow [ANDROID.md](ANDROID.md).

## Run locally

```
cp .env.example .env     # fill in DATABASE_URL etc.
npm install
npm run dev              # http://localhost:3000
npm test
```

Give another account admin access: `npm run make-admin -- someone@example.com`
