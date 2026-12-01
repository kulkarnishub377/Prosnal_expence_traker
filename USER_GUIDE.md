# Personal Ledger — Complete User Guide & Feature Presentation

**Personal Ledger** is an offline-first personal expense and cashflow tracker built in pure HTML, CSS, and JavaScript. Your financial data stays 100% on your own device with zero accounts, zero servers, and zero tracking.

---

## 1. Feature Overview

| Module | Capabilities |
| :--- | :--- |
| **Overview Dashboard** | Net Worth, Monthly Income/Expenses, Daily Safe-to-Spend pace, Due Bills quick confirmation, Backup reminder, 6-Month Cashflow chart, Budget Watch, Accounts Summary, Upcoming 7-Day Bills. |
| **Transactions Ledger** | Instant search (`/`), Month/Custom Date filters, Account/Category/Tag/Type/Amount filters, filtered summary strip, daily net subtotals, bulk recategorize/tag/delete, CSV export. |
| **Quick Entry & Splits** | Expense, Income, Transfer, and **Borrow / Give** entries; inline calculator (`240 + 65`); split across multiple categories; merchant category memory; compressed local receipt photos; Save & Add Another. |
| **Budgets** | Overall monthly cap + per-category budgets, progress thresholds (80% warning / 100% over), optional unused-budget rollover, daily safe-to-spend pace, unbudgeted spending view. |
| **Accounts & Credit Cards** | Cash, Bank, Savings, UPI/Wallets, and Credit Cards (limit, available credit, utilization bar), account-to-account transfers, one-tap statement reconciliation, archive/unarchive. |
| **Recurring & Bills** | Daily, weekly, biweekly, monthly, quarterly, and yearly schedules; Auto-post or Manual Confirm (with editable bill amount); skip/pause controls. |
| **Savings Goals & IOUs** | Savings goals with target date monthly estimates and linked account transfers; Borrowed/Lent (IOU) ledger with partial repayment history and optional ledger posting. |
| **Reports & Statements** | Period presets (`This Month`, `Last Month`, `Last 3/6 Months`, `This Year`, `Custom Month`), Canvas Cashflow & Cumulative Daily Spend charts, category deltas, top payees & tags, Print / Save as PDF. |
| **Data Safety & Security** | IndexedDB + `navigator.storage.persist()` + `localStorage` mirror + OPFS snapshots, 30-day Trash bin, JSON Vault Export/Merge/Replace, CSV importer with column mapper, disk file auto-sync, 4-digit local SHA-256 PIN lock (mobile numeric keyboard), balance mask (`••••`). |

---

## 2. Step-by-Step Usage Guide

### A. Initial Setup
1. Open the app and use the **Quick Setup** card on Overview to pick your **Currency** (`INR ₹`, `USD $`, `EUR €`, etc.) and optional starting Cash/Bank balances — or click **Load 45-day Sample Data** to explore reports and budgets immediately.
2. Add any additional wallets, savings accounts, or credit cards under **Accounts**. For credit cards with an unpaid balance, enter a negative opening balance (e.g., `-5000`).

### B. Logging Expenses, Income, Transfers & Borrow / Give
- Click **Add Entry** (or press `N` on desktop, or tap **+ Add** in the mobile bottom bar).
- **Four Modes**: **Expense**, **Income**, **Transfer**, and **Borrow / Give** (for lending money to someone or borrowing money while updating your cash/bank balance without distorting monthly spending reports).
- **Inline Math**: You can type arithmetic directly into the Amount box (e.g. `125 + 75` or `(800 - 120) / 2`) — the evaluated total updates live above the field.
- **Split Receipts**: Click **Split** next to Category to divide one transaction across 2+ categories.
- **Transfers**: Use **Transfer** when paying a credit card bill or withdrawing ATM cash from your bank so your monthly spending totals remain accurate.
- **Edit / Copy / Delete**: Tap any transaction row to edit it, duplicate (`Copy`), view/download its receipt photo, or move it to Trash (with immediate **Undo**).

### C. Budgets & Daily Safe Pace
- Go to **Budgets** to set an **Overall Monthly Limit** and per-category caps.
- When **Rollover** is enabled, unspent money from last month is automatically added to this month's effective limit.
- Click any category row to jump straight to **Transactions** filtered for that category and month.

### D. Recurring Bills, Loan Repayments, Goals & IOUs
- **Manual Confirm vs Auto-post**: Set fixed bills (rent, internet, salary) to **Auto-post**, and variable bills (electricity, gas) to **Manual Confirm** so you can adjust the exact bill amount when clicking **Mark Paid**.
- **Loan Repay & EMI Installments**: In **Recurring & Bills**, pick **Loan Repay — Pay Back** or **Loan Repay — Collect Back**, optionally link it to an open **Borrow / Give** IOU, and set **Total Installments** (or click **Schedule Repay** directly on an IOU card). Each posted installment automatically reduces the IOU balance and pauses when settled.
- **Goals**: Track savings progress and optionally record an account transfer whenever adding a contribution.
- **Borrowed & Lent (IOUs)**: Record money lent to or borrowed from contacts, log partial repayments, and optionally post repayments directly into your account ledger.

### E. Keeping Your Data Safe Long-Term
1. Go to **Backup & Settings** and click **Enable Storage Protection** (requests persistent browser storage so your device won't evict data under low storage).
2. Click **Export Full JSON Vault** periodically (or **Link Disk Auto-Backup File** in Chrome/Edge desktop) to keep a physical backup file outside the browser.
3. Restoring a JSON backup supports **Merge** (combine devices without duplicates) or **Full Replace** — and automatically saves a pre-restore safety snapshot so you can undo an accidental import.
4. Deleted transactions remain recoverable in the **Trash Bin** for 30 days.

### F. Installing Offline on Mobile (GitHub Pages PWA)
1. Push this repository to GitHub and enable **GitHub Pages** (`Settings -> Pages -> Deploy from main / root`).
2. Open your `https://<username>.github.io/<repo>/` URL on your phone:
   - **Android (Chrome / Edge)**: Tap **Install App** in the top bar (or browser menu -> *Install app*).
   - **iOS (Safari)**: Tap **Share -> Add to Home Screen**.
3. Once installed, the app runs full-screen and **100% offline** with all data stored locally on your device.

---

## 3. Keyboard Shortcuts (Desktop)

- `N` — Open Add Transaction modal
- `/` — Jump to Transactions search box
- `Esc` — Close open modal
- Eye button (top bar / sidebar) — Hide/show all currency figures (`••••`)
