"""SQLite connection handling and migrations."""
from __future__ import annotations

import sqlite3
from pathlib import Path

from .schema import schema_v1

MIGRATIONS = [schema_v1]  # index + 1 == schema version


def connect(path: str | Path) -> sqlite3.Connection:
    # isolation_level=None -> autocommit; write paths issue BEGIN IMMEDIATE explicitly.
    conn = sqlite3.connect(str(path), timeout=10, check_same_thread=False, isolation_level=None)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA busy_timeout = 10000")
    conn.execute("PRAGMA journal_mode = WAL")
    conn.execute("PRAGMA synchronous = NORMAL")
    return conn


def init_db(path: str | Path, migrations=None) -> None:
    migrations = migrations or MIGRATIONS
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    conn = connect(path)
    try:
        version = conn.execute("PRAGMA user_version").fetchone()[0]
        for i in range(version, len(migrations)):
            conn.execute("BEGIN IMMEDIATE")
            try:
                for stmt in _split(migrations[i]()):
                    conn.execute(stmt)
                conn.execute(f"PRAGMA user_version = {i + 1}")
                conn.execute("COMMIT")
            except Exception:
                conn.execute("ROLLBACK")
                raise
    finally:
        conn.close()


def _split(script: str) -> list[str]:
    # Schema contains no semicolons inside literals/comments except statement ends.
    out = []
    for raw in script.split(";"):
        stmt = "\n".join(l for l in raw.splitlines() if not l.strip().startswith("--")).strip()
        if stmt:
            out.append(stmt)
    return out
