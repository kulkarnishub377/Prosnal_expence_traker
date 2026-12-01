# Hishob — Offline Expense Tracker

A practical, fast, pure **HTML / CSS / JavaScript** personal expense tracker designed to run directly in any browser, host cleanly on **GitHub Pages**, and install on mobile or desktop as a **100% offline Progressive Web App (PWA)**.

## Key Features

- **Long-Term Local Persistence**: Stores your ledger in IndexedDB (`ExpenseLedgerDB`), automatically requests browser **Persistent Storage** (`navigator.storage.persist()`), keeps a `localStorage` emergency recovery mirror + OPFS snapshots, includes a 30-day soft-delete Trash bin, and supports full JSON Vault / Excel-safe CSV export & import (plus disk auto-sync in supported desktop browsers).
- **Quick Entry & Split Bills**: Fast Expense / Income / Transfer logging with inline arithmetic (`240 + 65`), category splits, payee auto-category suggestions, tags, and compressed local receipt photos.
- **Multi-Account Tracking**: Cash, Bank, Savings, UPI/Wallets, and Credit Cards (limit + utilization + balance reconciliation).
- **Budgets & Daily Pace**: Overall and per-category monthly budgets with rollover support and daily safe-to-spend pace.
- **Recurring Bills, Goals & IOUs**: Auto-posted or manual-confirm recurring rules, savings goals, and Borrowed/Lent tracking with partial settlements.
- **Offline Reports & PDF Print**: Custom Canvas charts (monthly cashflow & daily pace), category month-over-month breakdown, and print-ready monthly statements (`Save as PDF`).
- **Privacy & Security**: Quick balance hide (`••••`), dark/light ledger themes, and optional salted SHA-256 local PIN lock.

## Ways to Run

### 1. Host on GitHub Pages (Recommended for Mobile Offline App)
1. Push this repository to GitHub (`.nojekyll` is already included, and all paths are relative `./`).
2. In your GitHub repo: **Settings -> Pages -> Deploy from a branch (`main` / root)**.
3. Open the published `https://<username>.github.io/<repo>/` URL on your phone (Android Chrome or iOS Safari).
4. Tap **Install App** (or **Share -> Add to Home Screen** on iOS). Once installed, the Service Worker caches all files and the app works **100% offline** with all data stored locally on your phone.

#### Installed app name, icon and shortcuts
- The app is called **Hishob**. Android shows the manifest's `short_name`, which is **`#Hishob`**: the leading `#` makes most launchers sort it to the top of the app drawer (launchers differ, so this is a convention, not a guarantee). To change the name, edit `name` / `short_name` in `manifest.webmanifest` and the two `<meta>` names in `index.html`.
- Icons live in `assets/`. After changing `assets/icon.svg`, run `python tools/render_icons.py` (needs Pillow and Chrome/Edge) to rebuild the PNG set: 192/512, a full-bleed **maskable** icon, and the iPhone `apple-touch-icon`.
- Long-press the app icon (Android/desktop) for shortcuts: **Add expense, Add income, Transactions, Budgets**.
- **A name or icon change does not reach apps that are already installed.** Uninstall and install again (on iPhone: remove from Home Screen, then Share, Add to Home Screen). Bump `CACHE_NAME` in `sw.js` when you ship changes so browsers fetch fresh files.

#### Error pages (404 and 500)
- **`404.html`**: GitHub Pages (and Netlify / Firebase Hosting) serve it automatically for any address that does not exist. It is fully self-contained because it is served from the broken address itself, so relative links would not work. Its "Open Hishob" button uses the address the app saved the last time it opened (`hishob_home` in localStorage), so it also works when the app lives in a sub-folder.
- **`500.html`**: static hosts cannot serve a 500 page on their own. It is used by `python tools/serve.py` when something fails on the server, and it offers "Download my data" when a copy of the ledger is readable in the browser.
- **In the app:** if one page throws an error it shows a message with "Try again" instead of a blank area, and if the app cannot start at all it shows a full-screen "Something went wrong" with "Try again" and "Download my data". This works without any other file, so it also works in the single-file portable build.

### 2. Direct Browser Open (Desktop)
Double-click `index.html` directly — all scripts use classic ordered loading (zero build step, zero CORS issues).

### 3. Optional Python Helpers (No extra packages needed)
- **Local Server**: `python tools/serve.py` -> opens on `http://127.0.0.1:8080/index.html`
- **Single-File Portable Offline Bundle**: `python tools/build_portable.py` -> builds `dist/personal-ledger-portable.html` which you can copy directly to any phone or USB drive.

### 4. Feature Presentation, User Guide & Architecture Docs
- **In-App Guide**: Open **Backup & Settings -> User Guide & Feature Reference** inside the app, or open [guide.html](./guide.html) (works offline too).
- **Markdown Manual**: Read [USER_GUIDE.md](./USER_GUIDE.md) for the complete feature showcase and step-by-step instructions.
- **LLM & Knowledge Graph Docs**: See [llms.txt](./llms.txt), [llms-full.txt](./llms-full.txt), [KNOWLEDGE_GRAPH.md](./KNOWLEDGE_GRAPH.md), and [knowledge-graph.json](./knowledge-graph.json).

### 5. Browser Self-Test Suite
Open `tests/self-test.html` in any browser to run automated checks on expression parsing, balance math, split budgets, recurring catch-up, CSV round-trip, A4 statement generation, and IndexedDB/crypto helpers.
