"""Table specs: map ledger JSON objects <-> SQLite rows.

Each entity has typed columns for known fields and an ``extra`` JSON column for
anything else, so frontend fields added later survive a round-trip.
"""
from __future__ import annotations

import json
import math
from dataclasses import dataclass, field
from typing import Any

SQL_TYPES = {"text": "TEXT", "real": "REAL", "int": "INTEGER", "bool": "INTEGER", "json": "TEXT"}


@dataclass(frozen=True)
class Field:
    key: str  # JSON key in the ledger
    col: str  # SQL column
    kind: str  # text | real | int | bool | json
    emit_null: bool = False  # emit key as null when column is NULL (else omit)


@dataclass(frozen=True)
class Table:
    name: str
    fields: tuple[Field, ...]
    order: str = "position"  # "position" (array index) or "seq" (insertion order, newest first)
    extra_cols: tuple[str, ...] = ()  # additional INTEGER/TEXT columns managed by repo
    parent: str | None = None  # parent id column (child tables)
    indexes: tuple[str, ...] = ()
    skip_keys: tuple[str, ...] = ()  # JSON keys handled elsewhere (e.g. nested payments)

    @property
    def known_keys(self) -> set[str]:
        return {"id"} | {f.key for f in self.fields} | set(self.skip_keys)

    def ddl(self) -> str:
        cols = ["id TEXT PRIMARY KEY"]
        if self.parent:
            cols.append(f"{self.parent} TEXT NOT NULL REFERENCES debts(id) ON DELETE CASCADE")
        cols.append(f"{self.order} INTEGER NOT NULL")
        cols += [f"{f.col} {SQL_TYPES[f.kind]}" for f in self.fields]
        cols += [f"{c} INTEGER NOT NULL DEFAULT 0" for c in self.extra_cols]
        cols.append("extra TEXT NOT NULL DEFAULT '{}'")
        out = f"CREATE TABLE {self.name} (\n  " + ",\n  ".join(cols) + "\n);"
        for i, ix in enumerate(self.indexes):
            out += f"\nCREATE INDEX idx_{self.name}_{i} ON {self.name}({ix});"
        return out

    def columns(self) -> list[str]:
        cols = ["id"]
        if self.parent:
            cols.append(self.parent)
        cols.append(self.order)
        cols += [f.col for f in self.fields] + list(self.extra_cols) + ["extra"]
        return cols


def _is_num(v: Any) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def _encode_value(table: str, f: Field, v: Any) -> Any:
    if v is None:
        return None
    if f.kind == "text":
        if isinstance(v, str):
            return v
        if _is_num(v):
            return str(v)
        raise ValueError(f"{table}.{f.key} must be text")
    if f.kind in ("real", "int"):
        if not _is_num(v):
            raise ValueError(f"{table}.{f.key} must be a finite number")
        return float(v) if f.kind == "real" else int(v)
    if f.kind == "bool":
        return 1 if bool(v) else 0
    return json.dumps(v, separators=(",", ":"), ensure_ascii=False)


def encode(t: Table, obj: dict, order_val: int, parent_id: str | None = None, extra_vals: dict | None = None) -> tuple:
    """Build the row tuple for ``t.columns()``."""
    row: list[Any] = [obj["id"]]
    if t.parent:
        row.append(parent_id)
    row.append(order_val)
    row += [_encode_value(t.name, f, obj.get(f.key)) for f in t.fields]
    row += [int((extra_vals or {}).get(c, 0)) for c in t.extra_cols]
    extra = {k: v for k, v in obj.items() if k not in t.known_keys}
    row.append(json.dumps(extra, separators=(",", ":"), ensure_ascii=False, sort_keys=True))
    return tuple(row)


def decode(t: Table, row: Any) -> dict:
    out: dict[str, Any] = {"id": row["id"]}
    for f in t.fields:
        v = row[f.col]
        if v is None:
            if f.emit_null:
                out[f.key] = None
            continue
        if f.kind == "bool":
            out[f.key] = bool(v)
        elif f.kind == "json":
            out[f.key] = json.loads(v)
        else:
            out[f.key] = v
    out.update(json.loads(row["extra"] or "{}"))
    return out


T = Field
ACCOUNTS = Table("accounts", (
    T("name", "name", "text"), T("type", "type", "text"),
    T("openingBalance", "opening_balance", "real"), T("creditLimit", "credit_limit", "real"),
    T("note", "note", "text"), T("archived", "archived", "bool"),
))
CATEGORIES = Table("categories", (
    T("name", "name", "text"), T("type", "type", "text"),
    T("color", "color", "text"), T("short", "short", "text"),
))
TRANSACTIONS = Table("transactions", (
    T("date", "date", "text"), T("time", "time", "text"), T("type", "type", "text"),
    T("amount", "amount", "real"), T("categoryId", "category_id", "text"),
    T("accountId", "account_id", "text"), T("toAccountId", "to_account_id", "text"),
    T("fee", "fee", "real"), T("debtId", "debt_id", "text"), T("iouRole", "iou_role", "text"),
    T("person", "person", "text"), T("merchant", "merchant", "text"),
    T("tags", "tags", "json"), T("splits", "splits", "json", emit_null=True),
    T("notes", "notes", "text"), T("receiptId", "receipt_id", "text", emit_null=True),
    T("createdAt", "created_at", "text"), T("updatedAt", "updated_at", "text"),
    T("deletedAt", "deleted_at", "text"),
), order="seq", extra_cols=("in_trash",),
    indexes=("date", "account_id", "in_trash, seq"))
RECURRING = Table("recurring", (
    T("title", "title", "text"), T("type", "type", "text"), T("amount", "amount", "real"),
    T("categoryId", "category_id", "text"), T("accountId", "account_id", "text"),
    T("debtId", "debt_id", "text"), T("totalInstallments", "total_installments", "int"),
    T("completedCount", "completed_count", "int"), T("frequency", "frequency", "text"),
    T("nextDueDate", "next_due_date", "text"), T("anchorDay", "anchor_day", "int"),
    T("endDate", "end_date", "text"), T("autoPost", "auto_post", "bool"),
    T("paused", "paused", "bool"), T("notes", "notes", "text"),
))
GOALS = Table("goals", (
    T("name", "name", "text"), T("targetAmount", "target_amount", "real"),
    T("savedAmount", "saved_amount", "real"), T("targetDate", "target_date", "text"),
    T("accountId", "account_id", "text"), T("notes", "notes", "text"),
))
DEBTS = Table("debts", (
    T("direction", "direction", "text"), T("person", "person", "text"),
    T("amount", "amount", "real"), T("paidAmount", "paid_amount", "real"),
    T("date", "date", "text"), T("dueDate", "due_date", "text"),
    T("note", "note", "text"), T("settled", "settled", "bool"),
), skip_keys=("payments",))
DEBT_PAYMENTS = Table("debt_payments", (
    T("date", "date", "text"), T("amount", "amount", "real"), T("note", "note", "text"),
), parent="debt_id", indexes=("debt_id",))

LIST_TABLES = (ACCOUNTS, CATEGORIES, RECURRING, GOALS, DEBTS)

STATIC_DDL = """
CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE budgets (
  scope TEXT PRIMARY KEY,            -- 'overall' or 'cat:<categoryId>'
  limit_amount REAL NOT NULL DEFAULT 0,
  rollover INTEGER NOT NULL DEFAULT 0,
  extra TEXT NOT NULL DEFAULT '{}'
);
CREATE TABLE receipts (
  id TEXT PRIMARY KEY, data_url TEXT NOT NULL, size_bytes INTEGER NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE auth (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  pin_hash TEXT NOT NULL, salt TEXT NOT NULL, iterations INTEGER NOT NULL,
  pin_length INTEGER NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY, created_at TEXT NOT NULL, expires_at TEXT NOT NULL
);
"""


def schema_v1() -> str:
    parts = [STATIC_DDL]
    # debts must exist before debt_payments (FK)
    for t in (ACCOUNTS, CATEGORIES, TRANSACTIONS, RECURRING, GOALS, DEBTS, DEBT_PAYMENTS):
        parts.append(t.ddl())
    return "\n".join(parts)
