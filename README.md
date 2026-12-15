# Acharya Rajkumar Mishra – website v2

Node.js + Express + MongoDB rebuild of acharyarajkumarmishra.com with user accounts,
online booking with Razorpay, and an admin panel.

## What's inside

| Area | Pages |
|---|---|
| Public | Home, About (with FAQ), Services & fees, each service, Reviews, Contact |
| Users | Register / log in, dashboard, book a service (birth details saved), pay with Razorpay, bookings & payment history, profile, change password, cancel unpaid bookings, write reviews |
| Admin (`/admin`) | Dashboard (revenue this month / total, 6-month chart, bookings to schedule), bookings (filter, search, set status, schedule time, private notes, mark cash payments), payments (by status and month, totals), services & prices (add / edit / hide / delete), users (search, block, make admin), contact messages, review approval |

Security: hashed passwords (bcrypt), sessions stored in MongoDB, CSRF tokens on every form,
rate-limited login/contact, Helmet security headers, Razorpay amounts set on the server and
every payment verified by signature (plus optional webhook).

```
src/
  server.js          start-up: connect MongoDB, seed services + admin, listen
  app.js             Express app, security, sessions, routes
  models/index.js    User, Service, Booking, Payment, Message, Review
  routes/            public, auth, account, payments, webhook, admin
  lib/               razorpay, helpers, seed
views/               EJS templates (pages/, account/, admin/, partials/)
public/              css, js, images
scripts/             seed.js, make-admin.js
infra/render.yaml    Render Blueprint (set Blueprint Path to this file)
test/                npm test – HTTP tests + renders every template
```

## Deploy on Render (free)

1. **Database** – create a free cluster on MongoDB Atlas → Database Access: add a user →
   Network Access: allow `0.0.0.0/0` → Connect → Drivers → copy the connection string
   (put a database name such as `/acharya` before the `?`).
2. **Render** – New → Blueprint → pick this repo and the `v2-node` branch. In **Blueprint Path**
   enter `infra/render.yaml` (Render looks at the repo root unless told otherwise).
   Fill in the environment values it asks for:
   - `MONGODB_URI` – from step 1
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

## Run locally

```
cp .env.example .env     # fill in MONGODB_URI etc.
npm install
npm run dev              # http://localhost:3000
npm test
```

Give another account admin access: `npm run make-admin -- someone@example.com`
