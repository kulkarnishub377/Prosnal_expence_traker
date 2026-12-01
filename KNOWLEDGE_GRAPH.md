# Personal Ledger — Project Knowledge Graph

Complete structural, data-model, and dependency map of every file, module, view, persistence layer, export format, test, and Python utility in the repository. A machine-readable JSON version lives in [knowledge-graph.json](./knowledge-graph.json).

---

## 1. System Architecture & Dependency Graph

```mermaid
flowchart TD
  Index["index.html (App Shell & Modals)"]
  Guide["guide.html (Offline Feature Guide)"]
  SelfTest["tests/self-test.html (Self-Test Runner)"]
  Manifest["manifest.webmanifest"]
  SW["sw.js (Cache-First Offline Worker)"]

  CSS_T["css/tokens.css (Theme Tokens)"]
  CSS_L["css/layout.css (Shell, Mobile Nav, A4 @page)"]
  CSS_C["css/components.css (Components, Guide, A4 Styles)"]

  NS["js/namespace.js (App.utils)"]
  Calc["js/calc.js (App.calc)"]
  Store["js/storage.js (App.storage)"]
  Backup["js/backup.js (App.backup + A4 PDF Builder)"]
  Charts["js/charts.js (App.charts)"]
  Seed["js/seed.js (App.seed)"]
  State["js/state.js (App.state)"]
  AppJS["js/app.js (App.ui Router & Entry Modal)"]

  V_Ov["views/overview.js"]
  V_Led["views/ledger.js"]
  V_Bud["views/budgets.js"]
  V_Acc["views/accounts.js"]
  V_Rec["views/recurring.js"]
  V_Goal["views/goals.js (Goals & Borrow/Give)"]
  V_Rep["views/reports.js"]
  V_Set["views/settings.js (Diagnostics, Guide, Import)"]

  IDB[("IndexedDB: ExpenseLedgerDB")]
  Mirror[("localStorage Mirror")]
  OPFS[("OPFS Autosave Snapshot")]
  Disk[("Disk File Sync / JSON / CSV / A4 PDF")]

  PyServe["tools/serve.py"]
  PyBuild["tools/build_portable.py"]
  PyIcons["tools/generate_icons.py"]

  Index --> CSS_T & CSS_L & CSS_C & Manifest
  Index --> NS --> Calc --> Store --> Backup --> Charts --> Seed --> State --> AppJS
  AppJS --> V_Ov & V_Led & V_Bud & V_Acc & V_Rec & V_Goal & V_Rep & V_Set
  AppJS --> SW
  SW -. "Caches Offline" .-> Index & Guide & CSS_T & CSS_L & CSS_C & AppJS

  State --> Store & Calc & Seed & Backup
  Store --> IDB & Mirror & OPFS
  Backup --> Disk
  V_Rep --> Charts & Backup
  V_Set --> Backup & Guide & SelfTest
  V_Ov --> Charts

  SelfTest --> NS & Calc & Store & Backup & Seed
  PyBuild --> Index
  PyServe --> Index
```

---

## 2. Local Data Entity-Relationship Graph

```mermaid
erDiagram
  ACCOUNT ||--o{ TRANSACTION : "holds balance for"
  CATEGORY ||--o{ TRANSACTION : "classifies"
  CATEGORY ||--o| BUDGET : "has monthly cap"
  RECURRING_RULE }o--|| ACCOUNT : "posts into"
  RECURRING_RULE }o--|| CATEGORY : "uses category"
  RECURRING_RULE ||--o{ TRANSACTION : "generates"
  DEBT_IOU ||--o{ TRANSACTION : "links via debtId"
  GOAL }o--o| ACCOUNT : "optional target account"
  TRANSACTION ||--o| RECEIPT_BLOB : "stored in IndexedDB receipts"
  TRASH_ITEM ||--o| RECEIPT_BLOB : "30-day recovery window"

  ACCOUNT {
    string id PK
    string name
    string type "cash|bank|savings|wallet|credit|other"
    number openingBalance
    number creditLimit
    boolean archived
  }
  TRANSACTION {
    string id PK
    string date
    string type "expense|income|transfer|lend|borrow"
    number amount
    string accountId FK
    string toAccountId FK
    string categoryId FK
    string debtId FK
    string iouRole
    json splits
    string receiptId
  }
  DEBT_IOU {
    string id PK
    string direction "lent|borrowed"
    string person
    number amount
    number paidAmount
    boolean settled
    json payments
  }
  BUDGET {
    string categoryId PK
    number limit
    boolean rollover
  }
  GOAL {
    string id PK
    string name
    number targetAmount
    number savedAmount
    string targetDate
  }
```

---

## 3. Feature & Module Inventory

| Layer | File(s) | Responsibility |
| :--- | :--- | :--- |
| **App & PWA Shell** | `index.html`, `manifest.webmanifest`, `sw.js`, `.nojekyll`, `assets/icon.svg` | Responsive desktop/mobile shell, offline cache, GitHub Pages static compatibility |
| **Design System** | `css/tokens.css`, `css/layout.css`, `css/components.css` | Neutral paper/forest-green palette, compact spacing, no pill shapes, A4 `@page` print CSS |
| **Core Engine** | `js/namespace.js`, `js/calc.js`, `js/storage.js`, `js/state.js`, `js/seed.js` | Safe math parser, balance/transfer/lend/borrow accounting, multi-layer persistence, state management |
| **Exports & A4 PDF** | `js/backup.js` | Full JSON Vault, UTF-8 BOM CSV export/import, disk auto-sync, customizable A4 PDF/HTML statement builder |
| **Visualizations** | `js/charts.js` | DPI-scaled Canvas cashflow & cumulative daily spend charts, category drill-down bars |
| **Views** | `js/views/*.js` (`overview`, `ledger`, `budgets`, `accounts`, `recurring`, `goals`, `reports`, `settings`) | Complete personal finance workflows plus built-in User Guide |
| **Documentation & LLM** | `README.md`, `USER_GUIDE.md`, `guide.html`, `llms.txt`, `llms-full.txt`, `knowledge-graph.json`, `KNOWLEDGE_GRAPH.md` | Human user manual, interactive offline presentation, LLM context files, and project knowledge graph |
| **Tests & Python** | `tests/self-test.html`, `tools/serve.py`, `tools/build_portable.py`, `tools/generate_icons.py` | Browser automated checks, local dev server, single-file offline HTML bundler, PNG icon builder |
