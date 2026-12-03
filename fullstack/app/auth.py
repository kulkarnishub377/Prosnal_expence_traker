"""Optional per-user PIN app-lock: PBKDF2 hashing, unlock records, attempt throttling."""
from __future__ import annotations

import hashlib
import hmac
import re
import secrets
import sqlite3
import threading
import time
from datetime import datetime, timedelta, timezone

ITERATIONS = 200_000
SESSION_HOURS = 12
COOKIE = "hishob_session"
PIN_RE = re.compile(r"^\d{4,8}$")


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _hash(pin: str, salt: str, iterations: int) -> str:
    return hashlib.pbkdf2_hmac("sha256", pin.encode(), bytes.fromhex(salt), iterations).hex()


def pin_state(conn: sqlite3.Connection) -> dict:
    row = conn.execute("SELECT pin_length FROM auth WHERE id=1").fetchone()
    return {"enabled": bool(row), "length": row[0] if row else 0}


def set_pin(conn: sqlite3.Connection, pin: str) -> None:
    if not PIN_RE.match(pin or ""):
        raise ValueError("PIN must be 4 to 8 digits.")
    salt = secrets.token_hex(16)
    conn.execute(
        "INSERT INTO auth(id, pin_hash, salt, iterations, pin_length, updated_at) VALUES (1,?,?,?,?,?) "
        "ON CONFLICT(id) DO UPDATE SET pin_hash=excluded.pin_hash, salt=excluded.salt, "
        "iterations=excluded.iterations, pin_length=excluded.pin_length, updated_at=excluded.updated_at",
        (_hash(pin, salt, ITERATIONS), salt, ITERATIONS, len(pin), _now().isoformat()),
    )
    # Changing the PIN signs out every other session.
    conn.execute("DELETE FROM sessions")


def clear_pin(conn: sqlite3.Connection) -> None:
    conn.execute("DELETE FROM auth")
    conn.execute("DELETE FROM sessions")


def verify_pin(conn: sqlite3.Connection, pin: str) -> bool:
    row = conn.execute("SELECT pin_hash, salt, iterations FROM auth WHERE id=1").fetchone()
    if not row:
        return True
    if not isinstance(pin, str) or len(pin) > 64:
        return False
    return hmac.compare_digest(_hash(pin, row["salt"], row["iterations"]), row["pin_hash"])


def _tok_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def unlock_session(conn: sqlite3.Connection, token: str) -> None:
    """Mark this account session as PIN-unlocked (per-user DB)."""
    now = _now()
    conn.execute("DELETE FROM sessions WHERE expires_at < ?", (now.isoformat(),))
    conn.execute(
        "INSERT INTO sessions(token_hash, created_at, expires_at) VALUES (?,?,?) "
        "ON CONFLICT(token_hash) DO UPDATE SET expires_at=excluded.expires_at",
        (_tok_hash(token), now.isoformat(), (now + timedelta(hours=SESSION_HOURS)).isoformat()))


def session_valid(conn: sqlite3.Connection, token: str | None) -> bool:
    if not token:
        return False
    row = conn.execute("SELECT expires_at FROM sessions WHERE token_hash=?", (_tok_hash(token),)).fetchone()
    return bool(row) and row[0] >= _now().isoformat()


def lock_session(conn: sqlite3.Connection, token: str | None) -> None:
    if token:
        conn.execute("DELETE FROM sessions WHERE token_hash=?", (_tok_hash(token),))


def is_authorized(conn: sqlite3.Connection, token: str | None) -> bool:
    return (not pin_state(conn)["enabled"]) or session_valid(conn, token)


class Throttle:
    """Per-client login throttle. An attempt is reserved *before* the slow PIN hash runs, so
    parallel requests cannot exceed ``max_fails`` guesses per lockout window. After
    ``max_fails`` failures the client is locked, doubling each time up to 15 minutes."""

    def __init__(self, max_fails: int = 5):
        self.max_fails = max_fails
        self._lock = threading.Lock()
        self._state: dict[str, list] = {}  # key -> [fails, locked_until, strikes, pending]

    def _get(self, key: str) -> list:
        return self._state.setdefault(key, [0, 0.0, 0, 0])

    def begin(self, key: str) -> int:
        """Reserve an attempt. Returns 0 if allowed, else seconds to wait."""
        with self._lock:
            st = self._get(key)
            if st[1] > time.time():
                return max(1, int(st[1] - time.time() + 0.999))
            if st[0] + st[3] >= self.max_fails:
                return 1  # too many attempts already in flight
            st[3] += 1
            return 0

    def failure(self, key: str) -> None:
        with self._lock:
            st = self._get(key)
            st[3] = max(0, st[3] - 1)
            st[0] += 1
            if st[0] >= self.max_fails:
                st[2] += 1
                st[1] = time.time() + min(900, 15 * 2 ** (st[2] - 1))
                st[0] = 0

    def success(self, key: str) -> None:
        with self._lock:
            self._state.pop(key, None)

    def release(self, key: str) -> None:
        with self._lock:
            if key in self._state:
                self._state[key][3] = max(0, self._state[key][3] - 1)
