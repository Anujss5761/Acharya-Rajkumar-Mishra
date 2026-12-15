# Razorpay checkout setup (about 10 minutes)

The website already has the payment popup built in. It stays switched off (the old rzp.io
links keep working) until you finish these steps.

1. **Create the backend**
   - Open Google Sheets and create a new sheet called "ARM Payments".
   - Go to Extensions → Apps Script, delete what's there and paste everything from `Code.gs`.
   - At the top of `Code.gs`, set the price in rupees for each service. Leave 0 for anything
     you don't want sold online.

2. **Add your keys (stay private)**
   - In Apps Script, open Project Settings (gear icon) → Script Properties → Add property:
     - `RAZORPAY_KEY_ID` = `rzp_live_U9viMkLgCd1GUt`
     - `RAZORPAY_KEY_SECRET` = your Key Secret from Razorpay Dashboard → Account & Settings → API Keys
   - Never put the Key Secret in the website files or share it in chat.

3. **Deploy**
   - Deploy → New deployment → type "Web app".
   - Execute as: **Me**. Who has access: **Anyone**.
   - Authorise when asked, then copy the Web app URL (ends with `/exec`).

4. **Switch it on**
   - In `payments.js`, paste that URL into `backendUrl: ""`, then commit and push.

5. **Test**
   - Open the site: the "Pricing" link and "Consultation Fees" section appear.
   - Make one small real payment and check it shows as PAID in the "Payments" sheet and in
     your Razorpay Dashboard.

To change a price later: edit `PRICES` in Apps Script, then Deploy → Manage deployments →
Edit → Version: New version → Deploy. The URL stays the same.
