# Android app (Play Store)

The app is a **Trusted Web Activity**: it opens the live website full-screen using Chrome.
Login, bookings, Razorpay (incl. UPI apps) and the admin panel all work, and every website
update appears in the app instantly – no new app release needed.

## 1. Build the app (PWABuilder, no coding)

1. Open **https://www.pwabuilder.com**, enter your site address
   (e.g. `https://acharyarajkumarmishra.com` or your `onrender.com` link) → **Start**.
   Open the site in a browser once first so Render is awake.
2. It should find the manifest, service worker and icons. Click **Package for stores** → **Android** → **Generate Package**.
3. In **Options** check:
   - **Package ID:** `com.acharyarajkumarmishra.app` (can never be changed after publishing)
   - **App name:** `Acharya Rajkumar Mishra`, **Short name:** `Acharya Ji`
   - **Signing key:** *Create new*
   - **Notification delegation:** keep it **on** (it is by default) so app notifications for
     messages, calls and bookings appear as normal Android notifications.
4. Download the zip. Inside you get:
   - `*.aab` – upload this to the Play Store
   - `*.apk` – install this on your own phone to test
   - `signing.keystore` + `signing-key-info.txt` – **back these up safely** (Google Drive + pen drive).
     Without them you can never update the app.
   - `assetlinks.json` – contains your package name and SHA-256 fingerprint

## 2. Connect the app to the website (removes the address bar)

On Render → service → **Environment**, add:

| Key | Value |
|---|---|
| `ANDROID_PACKAGE` | `com.acharyarajkumarmishra.app` |
| `ANDROID_SHA256` | the `sha256_cert_fingerprints` value from `assetlinks.json` (looks like `AB:12:…`) |

Save and deploy, then check `https://YOUR-SITE/.well-known/assetlinks.json` shows them.

## 3. Test on your phone

Copy the `.apk` to your Android phone and open it (allow "install unknown apps"). The app should
open full-screen with no address bar. If you see an address bar, the fingerprint or package name
on Render doesn't match.

## 4. Publish on Google Play

1. Create a developer account at **play.google.com/console** (one-time US$25, identity verification
   takes a few days). New personal accounts must run a closed test with testers for 14 days
   before production – Play Console shows the exact requirement.
2. **Create app** → fill in the store listing (description, 512×512 icon from `public/icons/icon-512.png`,
   phone screenshots, privacy policy link), content rating and data-safety form.
3. Upload the `.aab` in a release.
4. After the first upload, go to **Test and release → App integrity → App signing** and copy the
   **App signing key certificate SHA-256**. Google re-signs Play Store downloads with this key, so add it
   to `ANDROID_SHA256` on Render, comma-separated after the first one:
   `AB:12:…(your key), CD:34:…(Google's key)`
   Otherwise the Play Store version shows an address bar.

## Updating the app

Website changes need nothing. Only rebuild in PWABuilder (with **Use existing key**, your
`signing.keystore`, and a higher version number) if you change the app name, icon or package settings.
