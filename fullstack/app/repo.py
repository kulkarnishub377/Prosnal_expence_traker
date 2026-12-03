"""Ledger persistence: validate -> diff against DB -> write only changed rows."""
from __future__ import annotations

import json
import re
import sqlite3
from datetime import datetime, timezone
from typing import Any

from . import schema as S

TX_TYPES = {"expense", "income", "transfer", "lend", "borrow"}
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}")
PIN_KEYS = ("pinEnabled", "pinHash", "pinSalt", "pinLength")
TOP_COLLECTIONS = {"settings", "accounts", "categories", "transactions", "budgets",
                   "recurring", "goals", "debts", "trash"}


class Conflict(Exception):
    def __init__(self, revision: int):
        self.revision = revision


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


# ---------------------------------------------------------------- validation
def _items(ledger: dict, key: str) -> list[dict]:
    v = ledger.get(key, [])
    if not isinstance(v, list):
        raise ValueError(f"{key} must be a list")
    for it in v:
        if not isinstance(it, dict):
            raise ValueError(f"{key} entries must be objects")
        i = it.get("id")
        if not isinstance(i, str) or not i or len(i) > 200:
            raise ValueError(f"{key} entries need a string id")
    return v


def validate(ledger: Any) -> dict:
    if not isinstance(ledger, dict):
        raise ValueError("ledger must be an object")
    if not isinstance(ledger.get("settings", {}), dict):
        raise ValueError("settings must be an object")
    for key in ("accounts", "categories", "recurring", "goals", "debts"):
        ids = [i["id"] for i in _items(ledger, key)]
        if len(ids) != len(set(ids)):
            raise ValueError(f"duplicate ids in {key}")
    tx = _items(ledger, "transactions")
    trash = _items(ledger, "trash")
    ids = [i["id"] for i in tx + trash]
    if len(ids) != len(set(ids)):
        raise ValueError("duplicate ids in transactions/trash")
    for t in tx + trash:
        if t.get("type") not in TX_TYPES:
            raise ValueError(f"transaction {t['id']}: invalid type")
        d = t.get("date")
        if not isinstance(d, str) or not DATE_RE.match(d):
            raise ValueError(f"transaction {t['id']}: invalid date")
        if "tags" in t and not (t["tags"] is None or (isinstance(t["tags"], list) and all(isinstance(x, str) for x in t["tags"]))):
            raise ValueError(f"transaction {t['id']}: tags must be a list of text")
        sp = t.get("splits")
        if sp is not None and not (isinstance(sp, list) and all(isinstance(x, dict) for x in sp)):
            raise ValueError(f"transaction {t['id']}: invalid splits")
    for d in ledger.get("debts", []):
        pays = d.get("payments", [])
        if not isinstance(pays, list) or not all(isinstance(p, dict) and isinstance(p.get("id"), str) and p["id"] for p in pays):
            raise ValueError(f"debt {d['id']}: payments need string ids")
    all_pay = [p["id"] for d in ledger.get("debts", []) for p in d.get("payments", [])]
    if len(all_pay) != len(set(all_pay)):
        raise ValueError("duplicate payment ids")
    b = ledger.get("budgets", {})
    if not isinstance(b, dict) or not isinstance(b.get("categories", {}), dict) or not isinstance(b.get("overall", {}), dict):
        raise ValueError("invalid budgets")
    if any(not isinstance(v, dict) for v in b.get("categories", {}).values()):
        raise ValueError("invalid category budget")
    return ledger


# ---------------------------------------------------------------------- read
def current_revision(conn: sqlite3.Connection) -> int:
    row = conn.execute("SELECT value FROM kv WHERE key='revision'").fetchone()
    return int(row[0]) if row else 0


def _rows(conn, t: S.Table, where: str = "", order: str | None = None):
    o = order or (f"{t.order} DESC" if t.order == "seq" else f"{t.order} ASC")
    return conn.execute(f"SELECT * FROM {t.name} {where} ORDER BY {o}").fetchall()


def read_snapshot(conn: sqlite3.Connection, get_pin_state) -> tuple[dict | None, int]:
    """Read ledger + revision from one consistent snapshot (single read transaction)."""
    conn.execute("BEGIN")
    try:
        rev = current_revision(conn)
        return read_ledger(conn, get_pin_state(conn)), rev
    finally:
        conn.execute("COMMIT")


def read_ledger(conn: sqlite3.Connection, pin_state: dict | None = None) -> dict | None:
    """Assemble the ledger JSON from tables. None if nothing was ever saved."""
    if current_revision(conn) == 0:
        return None
    ledger: dict[str, Any] = {k: json.loads(v) for k, v in conn.execute("SELECT key, value FROM meta")}
    settings = {k: json.loads(v) for k, v in conn.execute("SELECT key, value FROM settings")}
    ps = pin_state or {}
    settings.update(pinEnabled=bool(ps.get("enabled")), pinLength=int(ps.get("length") or 0), pinHash="", pinSalt="")
    ledger["settings"] = settings
    ledger["accounts"] = [S.decode(S.ACCOUNTS, r) for r in _rows(conn, S.ACCOUNTS)]
    ledger["categories"] = [S.decode(S.CATEGORIES, r) for r in _rows(conn, S.CATEGORIES)]
    ledger["transactions"] = [S.decode(S.TRANSACTIONS, r) for r in _rows(conn, S.TRANSACTIONS, "WHERE in_trash=0")]
    ledger["trash"] = [S.decode(S.TRANSACTIONS, r) for r in
                       _rows(conn, S.TRANSACTIONS, "WHERE in_trash=1", "COALESCE(deleted_at,'') DESC, seq DESC")]
    ledger["recurring"] = [S.decode(S.RECURRING, r) for r in _rows(conn, S.RECURRING)]
    ledger["goals"] = [S.decode(S.GOALS, r) for r in _rows(conn, S.GOALS)]
    pays: dict[str, list] = {}
    for r in conn.execute("SELECT * FROM debt_payments ORDER BY position"):
        pays.setdefault(r["debt_id"], []).append(S.decode(S.DEBT_PAYMENTS, r))
    debts = []
    for r in _rows(conn, S.DEBTS):
        d = S.decode(S.DEBTS, r)
        d["payments"] = pays.get(d["id"], [])
        debts.append(d)
    ledger["debts"] = debts
    budgets: dict[str, Any] = {"overall": {"limit": 0, "rollover": False}, "categories": {}}
    for r in conn.execute("SELECT * FROM budgets"):
        entry = {"limit": r["limit_amount"], "rollover": bool(r["rollover"]), **json.loads(r["extra"])}
        if r["scope"] == "overall":
            budgets["overall"] = entry
        else:
            budgets["categories"][r["scope"][4:]] = entry
    ledger["budgets"] = budgets
    return ledger


# --------------------------------------------------------------------- write
def _sync_table(conn, t: S.Table, wanted: list[tuple], key_idx: int = 0) -> None:
    """Upsert changed/new rows, delete rows not in ``wanted`` (tuples in t.columns() order)."""
    cols = t.columns()
    existing = {r[0]: tuple(r) for r in conn.execute(f"SELECT {', '.join(cols)} FROM {t.name}")}
    new_ids = {w[0] for w in wanted}
    gone = [(i,) for i in existing if i not in new_ids]
    if gone:
        conn.executemany(f"DELETE FROM {t.name} WHERE id=?", gone)
    ph = ", ".join("?" * len(cols))
    update = ", ".join(f"{c}=excluded.{c}" for c in cols[1:])
    sql = f"INSERT INTO {t.name} ({', '.join(cols)}) VALUES ({ph}) ON CONFLICT(id) DO UPDATE SET {update}"
    todo = [w for w in wanted if existing.get(w[0]) != w]
    if todo:
        conn.executemany(sql, todo)


def _replace_kv(conn, table: str, data: dict[str, Any]) -> None:
    conn.execute(f"DELETE FROM {table}")
    conn.executemany(f"INSERT INTO {table}(key, value) VALUES (?, ?)",
                     [(k, json.dumps(v, ensure_ascii=False)) for k, v in data.items()])


def write_ledger(conn: sqlite3.Connection, ledger: dict, base_revision: int | None) -> tuple[int, str]:
    """Persist the ledger atomically. Raises Conflict / ValueError."""
    validate(ledger)
    conn.execute("BEGIN IMMEDIATE")
    try:
        rev = current_revision(conn)
        if base_revision is not None and base_revision != rev:
            raise Conflict(rev)

        settings = {k: v for k, v in ledger.get("settings", {}).items() if k not in PIN_KEYS}
        _replace_kv(conn, "settings", settings)
        _replace_kv(conn, "meta", {k: v for k, v in ledger.items() if k not in TOP_COLLECTIONS})

        for t in S.LIST_TABLES:
            rows = [S.encode(t, it, i) for i, it in enumerate(ledger.get(t.name, []))]
            _sync_table(conn, t, rows)

        # transactions + trash share a table; keep insertion sequence stable per id
        seq_of = {r[0]: r[1] for r in conn.execute("SELECT id, seq FROM transactions")}
        next_seq = (max(seq_of.values()) if seq_of else 0)
        tx_rows = []
        # iterate oldest-first so a newly unshifted (front) item gets the highest seq
        for in_trash, items in ((1, ledger.get("trash", [])), (0, ledger.get("transactions", []))):
            for it in reversed(items):
                if it["id"] in seq_of:
                    s = seq_of[it["id"]]
                else:
                    next_seq += 1
                    s = seq_of[it["id"]] = next_seq
                tx_rows.append(S.encode(S.TRANSACTIONS, it, s, extra_vals={"in_trash": in_trash}))
        _sync_table(conn, S.TRANSACTIONS, tx_rows)

        pay_rows = []
        for d in ledger.get("debts", []):
            for i, p in enumerate(d.get("payments", [])):
                pay_rows.append(S.encode(S.DEBT_PAYMENTS, p, i, parent_id=d["id"]))
        # debts already synced; payments of removed debts were cascaded away
        _sync_table(conn, S.DEBT_PAYMENTS, pay_rows)

        b = ledger.get("budgets", {})
        conn.execute("DELETE FROM budgets")
        entries = [("overall", b.get("overall") or {})] + [("cat:" + k, v) for k, v in (b.get("categories") or {}).items()]
        for scope, cfg in entries:
            lim = cfg.get("limit", 0)
            if isinstance(lim, bool) or not isinstance(lim, (int, float)):
                raise ValueError(f"budget {scope}: limit must be a number")
            extra = {k: v for k, v in cfg.items() if k not in ("limit", "rollover")}
            conn.execute("INSERT INTO budgets(scope, limit_amount, rollover, extra) VALUES (?,?,?,?)",
                         (scope, float(lim), 1 if cfg.get("rollover") else 0, json.dumps(extra)))

        rev += 1
        ts = now_iso()
        conn.execute("INSERT INTO kv(key,value) VALUES('revision',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", (str(rev),))
        conn.execute("INSERT INTO kv(key,value) VALUES('updated_at',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", (ts,))
        conn.execute("COMMIT")
        return rev, ts
    except BaseException:
        conn.execute("ROLLBACK")
        raise
