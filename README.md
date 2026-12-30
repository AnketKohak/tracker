# My Tracker

A personal tracker for goals, daily habits, deadlines, expenses and income. It runs in the browser, saves to a free Firebase database, and you can install it as an app on your Mac and Android phone.

- **Hosting:** GitHub Pages (free)
- **Database:** Firebase Firestore, Spark plan (free, no card, never paused)
- **Sign-in:** your Google account. Only you can read your data.
- **Offline:** works without internet and syncs when you're back online.

No build step and no Node.js. It's plain HTML, CSS and JavaScript.

---

## Try it first (demo mode)

While `firebase-config.js` is empty, the app runs in **demo mode** and saves data only in that browser. To try it on your Mac:

```bash
cd tracker
python3 -m http.server 8000
```

Then open http://localhost:8000

---

## Step 1: Create the free Firebase database (about 10 minutes)

1. Go to https://console.firebase.google.com and click **Create a project**. Use any name, for example `my-tracker`. You can turn off Google Analytics.
2. **Add a web app:** on the project home page, click the **</>** (Web) icon. Give it a nickname, and **don't** tick Firebase Hosting. Firebase shows you a `firebaseConfig = { ... }` block. Copy the values into `firebase-config.js` in this folder.
3. **Turn on Google sign-in:** go to **Build → Authentication → Get started → Sign-in method → Google → Enable**, choose your support email, and click **Save**.
4. **Create the database:** go to **Build → Firestore Database → Create database**. Pick a location near you (for India, `asia-south1` Mumbai) and start in **production mode**.
5. **Set the security rules:** in Firestore, open the **Rules** tab, replace everything with the contents of `firestore.rules`, and click **Publish**. This makes sure only you can read and write your data.
6. **Allow your GitHub address:** go to **Authentication → Settings → Authorized domains → Add domain** and add `YOUR-GITHUB-USERNAME.github.io`.

Stay on the free **Spark** plan. Don't upgrade to Blaze, and there's nothing to pay.

## Step 2: Put it on GitHub Pages (about 5 minutes)

1. Create a new **public** repository on GitHub, for example `tracker`. GitHub Pages is free for public repos. Your data is not in the repo; it stays in Firebase behind your sign-in.
2. Upload all the files in this folder, including the `icons` folder. Either drag them into the repo page with **Add file → Upload files**, or use:
   ```bash
   cd tracker
   git init && git add . && git commit -m "My tracker"
   git branch -M main
   git remote add origin https://github.com/YOUR-GITHUB-USERNAME/tracker.git
   git push -u origin main
   ```
3. In the repo, go to **Settings → Pages → Build and deployment → Source: Deploy from a branch → Branch: `main` / `(root)` → Save**.
4. After about a minute your app is live at **https://YOUR-GITHUB-USERNAME.github.io/tracker/**

## Step 3: Install it on your devices

- **Mac (Chrome or Edge):** open the link, then click the install icon in the address bar (or **⋮ → Cast, save and share → Install page as app**). It opens in its own window and you can keep it in the Dock.
- **Mac (Safari 17+):** **File → Add to Dock**.
- **Android (Chrome):** open the link, then **⋮ → Add to Home screen → Install**.

Sign in with the same Google account on each device. Your data syncs between them automatically.

---

## Features

- **Status:** today at a glance. Habits done, goals progress, spent today and this month, savings, upcoming deadlines, budget alerts.
- **Goals:** a target with a progress bar, e.g. "Emergency fund ₹25,000 of ₹1,00,000". Use **Update** to add progress.
- **Daily habits:** tick each day to build a 🔥 streak. Tap a day in the week strip to fix a missed tick.
- **Deadlines:** days-left countdown, and they turn orange when close and red when overdue.
- **Money:** expenses and income by month, category breakdown, savings, and editing or deleting any entry.
- **Monthly budgets:** set a limit per category in Settings. You get a warning at 80% and an alert when you go over.
- **Launch alerts:** when you open the app after a set time, it asks for any expense you haven't logged yet. Defaults: Breakfast 09:00, Lunch 13:30, Evening tea 17:30, Dinner 21:30. If you open the app at 9:45 PM, it asks about dinner first, then any earlier meals you missed, then "Any other expense today?". **Skip** or **Skip all today** stops it from asking again that day. You can change the times, labels and categories in Settings.
- **CSV export:** for one month (Money tab) or everything (Settings), ready for Excel or Google Sheets.

> The launch alerts appear when you **open** the app. Web apps can't reliably send phone notifications at a set time while they're closed.

## Free-plan limits

Firestore's free quota is 1 GiB of storage, 50,000 reads and 20,000 writes per day. One person logging expenses every day uses a tiny fraction of that.

## Files

| File | What it is |
|---|---|
| `index.html`, `styles.css`, `app.js` | The app |
| `store.js` | Database layer (Firebase, or browser storage in demo mode) |
| `firebase-config.js` | **Your** Firebase keys go here |
| `firestore.rules` | Security rules to paste into Firebase |
| `manifest.webmanifest`, `sw.js`, `icons/` | Makes it installable and lets it work offline |
