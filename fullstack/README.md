# Hishob — full-stack edition

The Hishob expense tracker with a **Python (FastAPI) backend and SQLite storage**. Same app and features as the static version, but your data lives in a database on the server, behind a user account, instead of in the browser.

- **Backend:** FastAPI + the standard-library `sqlite3` (no ORM)
- **Frontend:** the original vanilla JavaScript app in `frontend/`, served by the same process (no build step)
- **Users:** register and sign in; every user gets a separate database file

## Quick start

Requires Python 3.10+.

```bash
cd fullstack
pip install -r requirements.txt
python run.py
```

Open <http://127.0.0.1:8000>, choose **Create account**, and start adding entries.

```bash
python run.py --port 9000                 # different port
python run.py --host 0.0.0.0              # reachable on your network (see Security)
python -m pytest -q                       # run the tests
```

## Features

Everything from the static app: accounts, income / expense / transfer / IOU entries, split transactions, receipt photos, budgets with rollover, recurring bills with auto-post, savings goals, reports, CSV/JSON/PDF export, backup and restore, trash with undo, themes.

Added in this edition:

| Feature | Details |
|---|---|
| **User accounts** | Register, sign in, sign out, change password, delete account (Settings → Account) |
| **Private data per user** | Each user's ledger is its own SQLite file, so users cannot see each other's data |
| **Optional PIN lock** | A 4-digit app lock on top of the login, checked on the server |
| **Safe multi-device use** | Each save carries a revision number; if another tab or device saved first you are asked whether to overwrite or reload |
| **Database download** | Settings → Storage → *Download database (.db)* (PIN data is removed from the copy) |
| **Dashboard header** | Shows the signed-in user with an avatar, greeting and net worth |

Not included: the offline/installable-app cache (it would store private API responses) and the single-file portable build. An internet connection to the server is required.

## Project layout

```
fullstack/
├── run.py                  start the server
├── requirements.txt
├── app/
│   ├── main.py             routes, security headers, static hosting
│   ├── accounts.py         users, passwords, account sessions (auth.db)
│   ├── auth.py             per-user PIN lock + login throttling
│   ├── repo.py             validate ledger, read it, write only changed rows
│   ├── schema.py           table definitions (JSON <-> rows)
│   └── db.py               connections, migrations
├── frontend/               the web app (index.html, css/, js/, assets/)
├── tests/test_api.py       pytest suite
├── data/                   created at runtime (gitignored)
│   ├── auth.db             usernames and password hashes
│   └── users/u<id>.db      one ledger per user
└── DESIGN.md               design notes
```

## Configuration

Environment variables (all optional):

| Variable | Default | Meaning |
|---|---|---|
| `HISHOB_DATA_DIR` | `fullstack/data` | Where the databases are stored |
| `HISHOB_ALLOW_REGISTRATION` | `1` | Set `0` to close sign-ups once your own account exists |
| `HISHOB_ALLOWED_HOSTS` | loopback names | Comma-separated `Host` header allow-list. `run.py` sets this from `--host` |
| `HISHOB_FRONTEND` | `fullstack/frontend` | Frontend folder to serve |

## How data is stored

The browser keeps one in-memory ledger, as in the static app. On every change it sends the ledger to `PUT /api/ledger`; the server validates it and updates only the rows that changed, in a single transaction, so a failed save changes nothing.

Tables in each user's database: `accounts`, `categories`, `transactions` (deleted entries are flagged as trash), `budgets`, `recurring`, `goals`, `debts`, `debt_payments`, `receipts`, `settings`, `meta`, `kv` (revision and safety snapshot), `auth` (PIN hash) and `sessions` (PIN unlocks). Every entity table also has an `extra` JSON column, so fields added to the frontend later are not lost.

## API

Interactive docs are at `/api/docs` while the server runs. All routes except those marked *public* need a signed-in session cookie.

| Route | Purpose |
|---|---|
| `GET /api/health` | *public* — liveness check |
| `GET /api/account/me` | *public* — who is signed in, is registration open |
| `POST /api/account/register` · `login` · `logout` | *public* — sign up / in / out |
| `PUT /api/account/password` | change password (signs out other devices) |
| `DELETE /api/account` | delete account and all its data |
| `GET /api/auth/status` · `POST /api/auth/login` · `POST /api/auth/lock` | PIN lock state, unlock, re-lock |
| `PUT` / `DELETE /api/auth/pin` | set or remove the PIN |
| `GET` / `PUT /api/ledger` | load / save the whole ledger (`baseRevision`; `409` on conflict) |
| `GET /api/receipts` · `GET` / `PUT` / `DELETE /api/receipts/{id}` | receipt photos |
| `GET` / `PUT` / `DELETE /api/snapshot` | "undo last import or reset" snapshot |
| `GET /api/diagnostics` | counts and database size |
| `GET /api/backup/database` | download your SQLite database |

## Security

- Passwords and PINs are hashed with PBKDF2-SHA256 (200,000 iterations) and a random salt. Only hashes are stored.
- Sessions are random tokens in an `HttpOnly`, `SameSite=Strict` cookie; only a hash of the token is stored. Account sessions last 14 days, PIN unlocks 12 hours.
- Login, PIN and sign-up attempts are rate-limited per client. The limit counts attempts in flight, so parallel requests cannot bypass it.
- Requests with an unexpected `Host` header are rejected (guards against DNS-rebinding).
- Uploads are limited to 60 MB per request and 8 MB per receipt, and receipts must be PNG/JPEG/WebP/GIF data URLs.

**Before exposing this beyond your own machine:**

- Run it behind HTTPS (a reverse proxy such as Caddy or nginx). Cookies are marked `Secure` automatically when the request arrives over HTTPS.
- Binding to `0.0.0.0` accepts any `Host`; close registration (`HISHOB_ALLOW_REGISTRATION=0`) once your accounts exist.
- Rate limits are kept in memory and keyed on the client IP, so they reset on restart. Behind a proxy every request appears to come from the proxy's address.
- Run a single server process; the login throttle is not shared between processes.
- Back up `data/` (or use the in-app database download). There is no password reset: a forgotten password means that account's data is unreachable.

## Known limits

- Each save sends the whole ledger (compressed). That is fine for personal-size data; per-record endpoints would be the next step if ledgers grow very large.
- Unlike the static app, nothing is cached in the browser, so the app does not work offline.
- The frontend JavaScript has been syntax-checked but not exercised by automated browser tests; the 42 backend tests cover the API, accounts, isolation and PIN logic.
