# ShrinkBox

Unsubscribe in bulk and clean up old emails in Gmail. Runs entirely in your browser (Chrome 116+).

## Set up (about 10 minutes, one time)

### 1. Load the extension to get its ID
1. Open `chrome://extensions` and switch on **Developer mode** (top right).
2. Click **Load unpacked** and choose this `shrinkbox` folder.
3. Copy the **ID** shown on the ShrinkBox card (a 32-letter string). Keep this folder where it is: moving it changes the ID.

### 2. Create the Google OAuth client
1. Go to https://console.cloud.google.com and create a project (for example "ShrinkBox").
2. **APIs & Services > Library**: search for **Gmail API** and click **Enable**.
3. **APIs & Services > OAuth consent screen** (called "Google Auth Platform" in newer consoles):
   - User type: **External**. Fill in the app name and your email.
   - Under **Data Access / Scopes**, add `https://www.googleapis.com/auth/gmail.modify`.
   - Under **Audience / Test users**, add your own Gmail address (and up to 99 others for testing).
4. **APIs & Services > Credentials > Create credentials > OAuth client ID**:
   - Application type: **Chrome extension**.
   - Item ID: paste the extension ID from step 1.
   - Click **Create** and copy the **Client ID**.

### 3. Connect the two
1. Open `manifest.json` and replace `YOUR_CLIENT_ID.apps.googleusercontent.com` with your Client ID.
2. Back on `chrome://extensions`, click the reload icon on the ShrinkBox card.
3. Click the ShrinkBox toolbar icon (pin it from the puzzle-piece menu). The side panel opens.
4. Click **Connect Gmail**. While the app is in testing mode, Google shows an "unverified app" warning. That is expected for your own test accounts: choose **Advanced > Go to ShrinkBox**.

## How to use it
1. **Scan** runs automatically after you connect. Use **Rescan** any time.
2. On **Subscribed**, tick senders and click **Unsubscribe from N**.
   - One-click senders are handled automatically.
   - Senders that need a confirmation page show **Needs your click**. Use **Open link**, finish on their page, then **Mark done**.
   - Already left a sender before installing? Select them and click **Already unsubscribed**.
3. On **Unsubscribed**, tick senders and click **Delete emails from N**. You see the exact count first, and emails go to Trash (recoverable for 30 days).

## What it can and can't do
- Reads only: sender, date, and the `List-Unsubscribe` headers. Never email bodies. Nothing is sent to any ShrinkBox server (there isn't one).
- One-click unsubscribes are sent as a "request sent" because browsers hide the sender's reply. If a sender keeps emailing, ShrinkBox flags it as **Still sending** after a rescan.
- Deleting removes **every** email from that sender, including receipts or account notices if the sender also sends those.
- The scan covers up to ~3,000 of your most recent subscription-style emails from the last year. Edit `MAX_MESSAGES` in `core/scanner.js` to change it.

## Before publishing to the Chrome Web Store
- Gmail's `gmail.modify` scope is "restricted": Google requires OAuth app verification (and possibly a security assessment) before the public can use it.
- You need a public privacy policy page stating that no email data leaves the browser.
- Add a `key` field to `manifest.json` so the extension ID stays fixed across machines.
