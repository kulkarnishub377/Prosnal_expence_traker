"""FastAPI application: JSON API under /api, static frontend at /.

Accounts live in data/auth.db; every user's ledger is a separate SQLite file
(data/users/u<id>.db), so one user can never read another's data.
"""
from __future__ import annotations

import json
import os
import re
import shutil
import sqlite3
import tempfile
from pathlib import Path
from typing import Any, Iterator

from fastapi import Depends, FastAPI, HTTPException, Request, Response
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from starlette.background import BackgroundTask
from starlette.middleware.trustedhost import TrustedHostMiddleware

from . import accounts, auth, repo
from .db import connect, init_db

BASE_DIR = Path(__file__).resolve().parent.parent
MAX_BODY = 60 * 1024 * 1024
MAX_RECEIPT = 8 * 1024 * 1024
RECEIPT_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,80}$")
DATA_URL_RE = re.compile(r"^data:image/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$")


class Credentials(BaseModel):
    username: str
    password: str


class PasswordChange(BaseModel):
    currentPassword: str
    newPassword: str


class PasswordOnly(BaseModel):
    password: str


class LedgerIn(BaseModel):
    ledger: dict[str, Any]
    baseRevision: int | None = None


class PinIn(BaseModel):
    pin: str


class ReceiptIn(BaseModel):
    dataUrl: str


class SnapshotIn(BaseModel):
    data: dict[str, Any]


def create_app(data_dir: str | Path | None = None, frontend_dir: str | Path | None = None,
               allow_registration: bool | None = None) -> FastAPI:
    data = Path(data_dir or os.environ.get("HISHOB_DATA_DIR") or BASE_DIR / "data")
    front = Path(frontend_dir or os.environ.get("HISHOB_FRONTEND") or BASE_DIR / "frontend")
    if allow_registration is None:
        allow_registration = os.environ.get("HISHOB_ALLOW_REGISTRATION", "1") != "0"
    auth_db = data / "auth.db"
    users_dir = data / "users"
    users_dir.mkdir(parents=True, exist_ok=True)
    init_db(auth_db, [accounts.auth_schema_v1])

    def user_db_path(user_id: int) -> Path:
        return users_dir / f"u{int(user_id)}.db"

    app = FastAPI(title="Hishob", docs_url="/api/docs", redoc_url=None, openapi_url="/api/openapi.json")
    app.add_middleware(GZipMiddleware, minimum_size=1024)
    # Reject unexpected Host headers (blocks DNS-rebinding reads of a PIN-less ledger).
    hosts = os.environ.get("HISHOB_ALLOWED_HOSTS", "127.0.0.1,localhost,[::1],testserver")
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=[h.strip() for h in hosts.split(",") if h.strip()])
    pin_throttle = auth.Throttle()
    login_throttle = auth.Throttle()
    register_throttle = auth.Throttle(max_fails=10)

    # ------------------------------------------------------------ dependencies
    def get_auth_conn() -> Iterator[sqlite3.Connection]:
        conn = connect(auth_db)
        try:
            yield conn
        finally:
            conn.close()

    def current_user(request: Request, aconn: sqlite3.Connection = Depends(get_auth_conn)) -> sqlite3.Row:
        user = accounts.session_user(aconn, request.cookies.get(auth.COOKIE))
        if not user:
            raise HTTPException(401, "auth_required")
        return user

    def user_conn(user: sqlite3.Row = Depends(current_user)) -> Iterator[sqlite3.Connection]:
        path = user_db_path(user["id"])
        if not path.exists():
            init_db(path)
        conn = connect(path)
        try:
            yield conn
        finally:
            conn.close()

    def require_auth(request: Request, conn: sqlite3.Connection = Depends(user_conn)) -> sqlite3.Connection:
        """Signed in AND (if the user set a PIN) PIN-unlocked."""
        if not auth.is_authorized(conn, request.cookies.get(auth.COOKIE)):
            raise HTTPException(401, "locked")
        return conn

    def set_session_cookie(request: Request, response: Response, token: str) -> None:
        response.set_cookie(auth.COOKIE, token, httponly=True, samesite="strict",
                            secure=request.url.scheme == "https", path="/",
                            max_age=accounts.SESSION_DAYS * 86400)

    def client_ip(request: Request) -> str:
        return request.client.host if request.client else "unknown"

    @app.middleware("http")
    async def guard(request: Request, call_next):
        try:
            if int(request.headers.get("content-length") or 0) > MAX_BODY:
                return JSONResponse({"detail": "Request too large"}, status_code=413)
        except ValueError:
            return JSONResponse({"detail": "Bad Content-Length"}, status_code=400)
        resp = await call_next(request)
        resp.headers.setdefault("X-Content-Type-Options", "nosniff")
        resp.headers.setdefault("Referrer-Policy", "same-origin")
        resp.headers.setdefault("X-Frame-Options", "DENY")
        resp.headers["Cache-Control"] = "no-store" if request.url.path.startswith("/api/") else "no-cache"
        return resp

    @app.get("/api/health")
    def health(aconn: sqlite3.Connection = Depends(get_auth_conn)):
        aconn.execute("SELECT 1")
        return {"status": "ok"}

    # ---------------------------------------------------------------- accounts
    @app.get("/api/account/me")
    def me(request: Request, aconn: sqlite3.Connection = Depends(get_auth_conn)):
        user = accounts.session_user(aconn, request.cookies.get(auth.COOKIE))
        return {"authenticated": bool(user), "username": user["username"] if user else None,
                "registrationOpen": allow_registration}

    @app.post("/api/account/register")
    def register(body: Credentials, request: Request, response: Response,
                 aconn: sqlite3.Connection = Depends(get_auth_conn)):
        if not allow_registration:
            raise HTTPException(403, "Registration is closed on this server.")
        key = "reg:" + client_ip(request)
        wait = register_throttle.begin(key)
        if wait:
            raise HTTPException(429, f"Too many sign-up attempts. Try again in {wait}s.", headers={"Retry-After": str(wait)})
        register_throttle.failure(key)  # every attempt counts toward the limit
        try:
            uid = accounts.create_user(aconn, body.username.strip(), body.password)
        except ValueError as e:
            raise HTTPException(422, str(e))
        except KeyError as e:
            raise HTTPException(409, str(e.args[0]))
        init_db(user_db_path(uid))
        set_session_cookie(request, response, accounts.create_session(aconn, uid))
        return {"ok": True, "username": body.username.strip()}

    @app.post("/api/account/login")
    def account_login(body: Credentials, request: Request, response: Response,
                      aconn: sqlite3.Connection = Depends(get_auth_conn)):
        key = f"login:{client_ip(request)}:{body.username.strip().lower()}"
        wait = login_throttle.begin(key)
        if wait:
            raise HTTPException(429, f"Too many attempts. Try again in {wait}s.", headers={"Retry-After": str(wait)})
        try:
            user = accounts.check_login(aconn, body.username.strip(), body.password)
        except BaseException:
            login_throttle.release(key)
            raise
        if not user:
            login_throttle.failure(key)
            raise HTTPException(401, "Wrong username or password.")
        login_throttle.success(key)
        set_session_cookie(request, response, accounts.create_session(aconn, user["id"]))
        return {"ok": True, "username": user["username"]}

    @app.post("/api/account/logout")
    def account_logout(request: Request, response: Response, aconn: sqlite3.Connection = Depends(get_auth_conn)):
        token = request.cookies.get(auth.COOKIE)
        user = accounts.session_user(aconn, token)
        if user:  # also drop the PIN unlock for this session
            path = user_db_path(user["id"])
            if path.exists():
                c = connect(path)
                try:
                    auth.lock_session(c, token)
                finally:
                    c.close()
        accounts.end_session(aconn, token)
        response.delete_cookie(auth.COOKIE, path="/")
        return {"ok": True}

    @app.put("/api/account/password")
    def change_password(body: PasswordChange, request: Request, user: sqlite3.Row = Depends(current_user),
                        aconn: sqlite3.Connection = Depends(get_auth_conn)):
        if not accounts.check_login(aconn, user["username"], body.currentPassword):
            raise HTTPException(403, "Current password is wrong.")
        try:
            accounts.change_password(aconn, user["id"], body.newPassword, request.cookies.get(auth.COOKIE))
        except ValueError as e:
            raise HTTPException(422, str(e))
        return {"ok": True}

    @app.delete("/api/account")
    def delete_account(body: PasswordOnly, response: Response, user: sqlite3.Row = Depends(current_user),
                       aconn: sqlite3.Connection = Depends(get_auth_conn)):
        if not accounts.check_login(aconn, user["username"], body.password):
            raise HTTPException(403, "Password is wrong.")
        accounts.delete_user(aconn, user["id"])
        base = user_db_path(user["id"])
        for suffix in ("", "-wal", "-shm"):
            try:
                Path(str(base) + suffix).unlink()
            except FileNotFoundError:
                pass
        response.delete_cookie(auth.COOKIE, path="/")
        return {"ok": True}

    # -------------------------------------------------------- PIN app-lock (per user)
    @app.get("/api/auth/status")
    def auth_status(request: Request, conn: sqlite3.Connection = Depends(user_conn)):
        st = auth.pin_state(conn)
        return {"pinEnabled": st["enabled"], "pinLength": st["length"],
                "authenticated": auth.is_authorized(conn, request.cookies.get(auth.COOKIE))}

    @app.post("/api/auth/login")
    def pin_unlock(body: PinIn, request: Request, user: sqlite3.Row = Depends(current_user),
                   conn: sqlite3.Connection = Depends(user_conn)):
        if not auth.pin_state(conn)["enabled"]:
            return {"ok": True}
        key = f"pin:{user['id']}"
        wait = pin_throttle.begin(key)
        if wait:
            raise HTTPException(429, f"Too many attempts. Try again in {wait}s.", headers={"Retry-After": str(wait)})
        try:
            good = auth.verify_pin(conn, body.pin)
        except BaseException:
            pin_throttle.release(key)
            raise
        if not good:
            pin_throttle.failure(key)
            raise HTTPException(401, "Wrong PIN")
        pin_throttle.success(key)
        auth.unlock_session(conn, request.cookies.get(auth.COOKIE))
        return {"ok": True}

    @app.post("/api/auth/lock")
    def pin_lock(request: Request, conn: sqlite3.Connection = Depends(user_conn)):
        auth.lock_session(conn, request.cookies.get(auth.COOKIE))
        return {"ok": True}

    @app.put("/api/auth/pin")
    def put_pin(body: PinIn, request: Request, conn: sqlite3.Connection = Depends(require_auth)):
        try:
            auth.set_pin(conn, body.pin)
        except ValueError as e:
            raise HTTPException(422, str(e))
        auth.unlock_session(conn, request.cookies.get(auth.COOKIE))  # set_pin cleared all unlocks
        return {"ok": True, "pinLength": len(body.pin)}

    @app.delete("/api/auth/pin")
    def delete_pin(conn: sqlite3.Connection = Depends(require_auth)):
        auth.clear_pin(conn)
        return {"ok": True}

    # ------------------------------------------------------------------ ledger
    @app.get("/api/ledger")
    def get_ledger(conn: sqlite3.Connection = Depends(require_auth)):
        ledger, revision = repo.read_snapshot(conn, auth.pin_state)
        return {"ledger": ledger, "revision": revision}

    @app.put("/api/ledger")
    def put_ledger(body: LedgerIn, conn: sqlite3.Connection = Depends(require_auth)):
        try:
            rev, ts = repo.write_ledger(conn, body.ledger, body.baseRevision)
        except repo.Conflict as c:
            return JSONResponse({"detail": "conflict", "revision": c.revision}, status_code=409)
        except ValueError as e:
            raise HTTPException(422, str(e))
        return {"revision": rev, "updatedAt": ts}

    @app.get("/api/diagnostics")
    def diagnostics(user: sqlite3.Row = Depends(current_user), conn: sqlite3.Connection = Depends(require_auth)):
        count = lambda sql: conn.execute(sql).fetchone()[0]
        path = user_db_path(user["id"])
        return {
            "sqliteVersion": sqlite3.sqlite_version,
            "schemaVersion": count("PRAGMA user_version"),
            "databaseBytes": path.stat().st_size if path.exists() else 0,
            "revision": repo.current_revision(conn),
            "transactions": count("SELECT COUNT(*) FROM transactions WHERE in_trash=0"),
            "trash": count("SELECT COUNT(*) FROM transactions WHERE in_trash=1"),
            "receipts": count("SELECT COUNT(*) FROM receipts"),
            "receiptBytes": count("SELECT COALESCE(SUM(size_bytes),0) FROM receipts"),
        }

    # ---------------------------------------------------------------- receipts
    def check_receipt_id(rid: str) -> None:
        if not RECEIPT_ID_RE.match(rid):
            raise HTTPException(422, "Invalid receipt id")

    @app.get("/api/receipts")
    def all_receipts(conn: sqlite3.Connection = Depends(require_auth)):
        return {r["id"]: r["data_url"] for r in conn.execute("SELECT id, data_url FROM receipts")}

    @app.get("/api/receipts/{rid}")
    def get_receipt(rid: str, conn: sqlite3.Connection = Depends(require_auth)):
        check_receipt_id(rid)
        row = conn.execute("SELECT data_url FROM receipts WHERE id=?", (rid,)).fetchone()
        if not row:
            raise HTTPException(404, "Receipt not found")
        return {"dataUrl": row[0]}

    @app.put("/api/receipts/{rid}")
    def put_receipt(rid: str, body: ReceiptIn, conn: sqlite3.Connection = Depends(require_auth)):
        check_receipt_id(rid)
        if len(body.dataUrl) > MAX_RECEIPT or not DATA_URL_RE.match(body.dataUrl):
            raise HTTPException(422, "Receipt must be a PNG/JPEG/WebP/GIF data URL under 8 MB")
        conn.execute(
            "INSERT INTO receipts(id, data_url, size_bytes, created_at) VALUES (?,?,?,?) "
            "ON CONFLICT(id) DO UPDATE SET data_url=excluded.data_url, size_bytes=excluded.size_bytes",
            (rid, body.dataUrl, len(body.dataUrl), repo.now_iso()))
        return {"ok": True}

    @app.delete("/api/receipts/{rid}")
    def delete_receipt(rid: str, conn: sqlite3.Connection = Depends(require_auth)):
        check_receipt_id(rid)
        conn.execute("DELETE FROM receipts WHERE id=?", (rid,))
        return {"ok": True}

    # ---------------------------------------------------------------- snapshot
    @app.get("/api/snapshot")
    def get_snapshot(conn: sqlite3.Connection = Depends(require_auth)):
        row = conn.execute("SELECT value FROM kv WHERE key='pre_restore_snapshot'").fetchone()
        return {"snapshot": json.loads(row[0]) if row else None}

    @app.put("/api/snapshot")
    def put_snapshot(body: SnapshotIn, conn: sqlite3.Connection = Depends(require_auth)):
        snap = {"savedAt": repo.now_iso(), "data": body.data}
        conn.execute("INSERT INTO kv(key,value) VALUES('pre_restore_snapshot',?) "
                     "ON CONFLICT(key) DO UPDATE SET value=excluded.value", (json.dumps(snap),))
        return {"ok": True}

    @app.delete("/api/snapshot")
    def delete_snapshot(conn: sqlite3.Connection = Depends(require_auth)):
        conn.execute("DELETE FROM kv WHERE key='pre_restore_snapshot'")
        return {"ok": True}

    # ---------------------------------------------------------- database backup
    @app.get("/api/backup/database")
    def backup_database(conn: sqlite3.Connection = Depends(require_auth)):
        fd, tmp = tempfile.mkstemp(suffix=".db")
        os.close(fd)
        dest = sqlite3.connect(tmp)
        try:
            conn.backup(dest)
            # The copy must not carry the PIN hash or unlock records.
            dest.execute("DELETE FROM auth")
            dest.execute("DELETE FROM sessions")
            dest.commit()
        finally:
            dest.close()
        return FileResponse(tmp, media_type="application/vnd.sqlite3", filename="hishob-backup.db",
                            background=BackgroundTask(os.unlink, tmp))

    @app.api_route("/api/{rest:path}", methods=["GET", "POST", "PUT", "DELETE", "PATCH"], include_in_schema=False)
    def api_not_found(rest: str):
        raise HTTPException(404, "Unknown API route")

    if front.is_dir():
        app.mount("/", StaticFiles(directory=str(front), html=True), name="frontend")
    return app


def get_app() -> FastAPI:  # uvicorn factory entry point
    return create_app()
