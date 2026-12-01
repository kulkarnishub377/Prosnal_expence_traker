# Personal Ledger — Offline Expense Tracker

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
