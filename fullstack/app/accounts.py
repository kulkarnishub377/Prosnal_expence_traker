"""User accounts: registration, password login, account sessions (stored in auth.db).

Each user's ledger lives in its own SQLite file, so users are isolated by construction.
"""
from __future__ import annotations

import hashlib
import hmac
import re
import secrets
import sqlite3
from datetime import datetime, timedelta, timezone

ITERATIONS = 200_000
SESSION_DAYS = 14
USERNAME_RE = re.compile(r"^[A-Za-z0-9_.-]{3,32}$")
MIN_PASSWORD = 8
MAX_PASSWORD = 128
_DUMMY_SALT = "00" * 16

AUTH_SCHEMA = """
CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  iterations INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE account_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX idx_account_sessions_user ON account_sessions(user_id)
"""


def auth_schema_v1() -> str:
    return AUTH_SCHEMA


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _hash(password: str, salt: str, iterations: int) -> str:
    return hashlib.pbkdf2_hmac("sha256", password.encode(), bytes.fromhex(salt), iterations).hex()


def _tok(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def validate_credentials(username: str, password: str) -> None:
    if not USERNAME_RE.match(username or ""):
        raise ValueError("Username must be 3-32 characters: letters, numbers, dot, dash or underscore.")
    validate_password(password)


def validate_password(password: str) -> None:
    if not isinstance(password, str) or not (MIN_PASSWORD <= len(password) <= MAX_PASSWORD):
        raise ValueError(f"Password must be {MIN_PASSWORD}-{MAX_PASSWORD} characters.")


def create_user(conn: sqlite3.Connection, username: str, password: str) -> int:
    """Create a user. Raises ValueError (invalid) or KeyError (username taken)."""
    validate_credentials(username, password)
    salt = secrets.token_hex(16)
    try:
        cur = conn.execute(
            "INSERT INTO users(username, password_hash, salt, iterations, created_at) VALUES (?,?,?,?,?)",
            (username, _hash(password, salt, ITERATIONS), salt, ITERATIONS, _now().isoformat()))
    except sqlite3.IntegrityError:
        raise KeyError("That username is already taken.")
    return int(cur.lastrowid)


def check_login(conn: sqlite3.Connection, username: str, password: str) -> sqlite3.Row | None:
    """Return the user row if credentials are right. Does equal work for unknown users."""
    row = conn.execute("SELECT * FROM users WHERE username = ?", (username or "",)).fetchone()
    if not isinstance(password, str) or len(password) > MAX_PASSWORD:
        password = ""
    if not row:
        _hash(password, _DUMMY_SALT, ITERATIONS)  # equalise timing, avoid user enumeration
        return None
    ok = hmac.compare_digest(_hash(password, row["salt"], row["iterations"]), row["password_hash"])
    return row if ok else None


def create_session(conn: sqlite3.Connection, user_id: int) -> str:
    token = secrets.token_urlsafe(32)
    now = _now()
    conn.execute("DELETE FROM account_sessions WHERE expires_at < ?", (now.isoformat(),))
    conn.execute("INSERT INTO account_sessions(token_hash, user_id, created_at, expires_at) VALUES (?,?,?,?)",
                 (_tok(token), user_id, now.isoformat(), (now + timedelta(days=SESSION_DAYS)).isoformat()))
    return token


def session_user(conn: sqlite3.Connection, token: str | None) -> sqlite3.Row | None:
    if not token:
        return None
    return conn.execute(
        "SELECT u.* FROM account_sessions s JOIN users u ON u.id = s.user_id "
        "WHERE s.token_hash = ? AND s.expires_at >= ?", (_tok(token), _now().isoformat())).fetchone()


def end_session(conn: sqlite3.Connection, token: str | None) -> None:
    if token:
        conn.execute("DELETE FROM account_sessions WHERE token_hash = ?", (_tok(token),))


def change_password(conn: sqlite3.Connection, user_id: int, new_password: str, keep_token: str | None) -> None:
    validate_password(new_password)
    salt = secrets.token_hex(16)
    conn.execute("UPDATE users SET password_hash=?, salt=?, iterations=? WHERE id=?",
                 (_hash(new_password, salt, ITERATIONS), salt, ITERATIONS, user_id))
    # Sign out every other device.
    conn.execute("DELETE FROM account_sessions WHERE user_id=? AND token_hash != ?",
                 (user_id, _tok(keep_token or "")))


def delete_user(conn: sqlite3.Connection, user_id: int) -> None:
    conn.execute("DELETE FROM users WHERE id=?", (user_id,))  # sessions cascade
