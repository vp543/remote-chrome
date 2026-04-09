# RemoteChrome

Control any Chrome tab remotely from your phone or laptop. Built as a private single-user tool.

## What it does

- **Screenshot view**: tap "Refresh View" on the remote, see the current tab
- **Click anywhere** on the screenshot → clicks that spot in Chrome
- **URL bar**: navigate to any page
- **Type text** into focused inputs (works with any form)
- **Keyboard shortcuts**: Enter, Tab, Escape, arrow keys
- **Scroll** up/down
- **Tab management**: list tabs, switch, open new, close
- **Back / forward / reload**
- Works from **phone OR laptop** (same responsive web page)
- Works over any network — cell data, different wifi, anywhere

## How it works

```
 [Remote page]            [Firebase Realtime DB]         [Chrome Extension]
 phone/laptop  ── command ──>   sessions/{id}    <── poll ── Chrome service worker
               <── result ───                    ── write ──>  executes on active tab
```

- Extension polls Firebase every 1 second for new commands
- Remote page writes commands to Firebase
- Extension executes and writes back the result
- Screenshots travel the same path (base64 in the result field)

## One-time setup (~10 minutes)

### Step 1 — Create a Firebase project

1. Go to https://console.firebase.google.com
2. Click **Add project**. Name it whatever (e.g. `remote-chrome-yourname`). Skip Google Analytics.
3. In the left sidebar click **Build → Realtime Database**.
4. Click **Create Database**. Pick a location. Choose **Start in test mode** (we'll lock it down in step 3).
5. Copy the database URL at the top — it looks like `https://remote-chrome-yourname-default-rtdb.firebaseio.com/`. Save it — you'll paste it in the extension popup and remote page.

### Step 2 — Install the Chrome extension

1. Open Chrome → `chrome://extensions`
2. Toggle **Developer mode** on (top right)
3. Click **Load unpacked**
4. Select the `extension/` folder from this project
5. Pin the RemoteChrome icon to your toolbar

### Step 3 — (Optional but recommended) Lock down Firebase rules

Firebase "test mode" rules expire after 30 days and allow anyone to read/write. The included `firebase.rules.json` is a minimum floor that requires a session ID of at least 12 characters. For stronger security (optional for single-user personal tools):

1. Open Firebase console → **Realtime Database → Rules** tab
2. Paste the contents of `firebase.rules.json`
3. Click **Publish**

Since the session ID acts as a shared secret, keep it long and unique. The extension's "NEW" button generates a 16-character random ID.

### Step 4 — Host the remote page

You need the `remote/` folder accessible as a URL so your phone can open it. Three options:

**Option A — GitHub Pages (easiest, recommended)**
1. Create a new GitHub repo (e.g. `remote-chrome-ui`) and push the `remote/` folder contents to it
2. In repo settings → Pages → enable Pages on `main` branch
3. Open `https://<your-username>.github.io/remote-chrome-ui/` on your phone

**Option B — Firebase Hosting**
```bash
cd remote-chrome
npx firebase-tools init hosting  # select "remote" as your public directory
npx firebase-tools deploy
```

**Option C — Local server on same wifi**
```bash
cd remote-chrome/remote
python -m http.server 8000
```
Then on your phone, open `http://<laptop-ip>:8000` — only works when phone is on the same wifi as your laptop.

### Step 5 — Connect

**On your laptop (Chrome):**
1. Click the RemoteChrome extension icon
2. Paste your Firebase Database URL
3. Click **NEW** to generate a session ID (copy it!)
4. Click **Save Credentials**
5. Navigate to the tab you want to control
6. Click **Start Session on Current Tab**

**On your phone / other laptop (remote page):**
1. Open the remote page URL
2. Paste the Firebase Database URL
3. Paste the same session ID from step 5
4. Tap **Connect**
5. Tap **Refresh View** — you should see a screenshot of the target tab

You're live. Tap on the screenshot to click. Use the URL bar to navigate. Use the type field to fill in forms.

## Security notes

- The session ID is a shared secret. Anyone who knows it + your Firebase URL can control your session. Keep it private.
- Only *one* tab is controlled at a time — the tab that was active when you clicked "Start Session". Switch targets by stopping the session, activating a new tab, and starting again.
- The extension never touches your OS, filesystem, or other apps. It's sandboxed to Chrome tabs only.
- The extension only activates when you click "Start Session". When stopped, no polling happens.

## Troubleshooting

**"No response from extension"** on remote page
- Make sure the extension popup says "ACTIVE — polling Firebase every second."
- Make sure Firebase URL + session ID match exactly on both sides
- Check the Firebase console Data tab — you should see `sessions/{your-id}/command` appear when you tap a button

**Clicks don't register on some sites**
- Some sites (banking, payment pages) reject synthetic clicks. Those pages will need a future version using `chrome.debugger` API.

**Screenshot is blank**
- The target tab may be a `chrome://` page or Chrome Web Store — these can't be captured for security reasons. Navigate to a normal webpage.

**Latency is ~1-2 seconds**
- This is the polling interval. For lower latency, a future version can use WebRTC direct peer-to-peer.

## Files

```
remote-chrome/
├── extension/              ← load this as unpacked in chrome://extensions
│   ├── manifest.json
│   ├── background.js       ← service worker, Firebase polling, command execution
│   ├── popup.html
│   └── popup.js
├── remote/                 ← host this folder as a web page
│   ├── index.html
│   ├── style.css
│   └── app.js
├── firebase.rules.json     ← paste into Firebase console Rules tab
└── README.md
```

## Future upgrades

- **WebRTC P2P** for live video + sub-100ms latency
- **`chrome.debugger` input dispatch** to work on locked-down sites (shows "being debugged" banner)
- **Multi-tab simultaneous control**
- **Auth with Firebase Auth** instead of shared secret
