# Hishob full-stack — design & build plan

## Goal
Same app and features as the static version, but data lives in a **SQLite database behind a Python (FastAPI) API** instead of browser storage. Frontend stays vanilla JS (no build step), served by the same Python process.

## Decisions
| Area | Choice | Why |
|---|---|---|
| Backend | FastAPI + stdlib `sqlite3` (no ORM) | Small surface, easy to audit, validation built in |
| Frontend | Existing JS copied to `frontend/`; only `storage.js` rewritten (+ small edits in `state.js`, `app.js`, `settings.js`) | All business logic (`calc.js`, views) keeps working unchanged |
| API shape | Whole-ledger `GET/PUT /api/ledger` + receipts, snapshot, auth endpoints | The UI already works on one in-memory ledger; the server maps it to relational tables and writes only changed rows |
| Concurrency | Integer `revision`; client sends `baseRevision`, server answers 409 on mismatch | Two tabs/devices cannot silently overwrite each other |
| Auth | Optional PIN, PBKDF2-SHA256 (200k) stored in `auth` table, HttpOnly SameSite=Strict session cookie, login rate-limit | PIN is enforced by the server, not just hidden by the UI |
| Offline/PWA | Service worker removed (it would cache `/api` responses) | Data is server-owned |
| Local-only | Linked disk-backup file handle stays in browser IndexedDB | File handles cannot be sent to a server |

## Schema (SQLite, `PRAGMA user_version` migrations)
`accounts`, `categories`, `transactions` (+`in_trash` flag; trash = soft-deleted rows), `budgets`, `recurring`, `goals`, `debts`, `debt_payments` (FK → debts, cascade), `receipts`, `settings` (k/v JSON), `meta` (top-level flags), `kv` (revision, snapshot), `auth`, `sessions`.
Every entity table has typed columns for known fields plus an `extra` JSON column, so unknown/future fields round-trip without loss.

## API
`GET /api/health` · `GET /api/auth/status` · `POST /api/auth/login|logout` · `PUT|DELETE /api/auth/pin` · `GET|PUT /api/ledger` · `GET /api/receipts` · `GET|PUT|DELETE /api/receipts/{id}` · `GET|PUT|DELETE /api/snapshot` · `GET /api/diagnostics` · `GET /api/backup/database`

## Plan
1. `app/schema.py`, `db.py` — table specs, DDL, migrations
2. `app/repo.py` — validate, read, diff-write ledger
3. `app/auth.py` — PIN, sessions, rate limit
4. `app/main.py` — routes, static hosting, security headers
5. `tests/` — pytest: round-trip, deletes, conflict, validation, auth, receipts
6. Frontend: API-backed `storage.js`, server-side PIN, remove SW
7. Independent review (Opus), fix findings

## Known limits
Saves send the whole ledger (gzip'd); fine for personal-size data, delta endpoints are the next step if it grows. Rate-limit state is in-memory (single process).
