import copy
import sqlite3

import pytest
from fastapi.testclient import TestClient

from app import auth
from app.main import create_app

PNG = "data:image/png;base64,iVBORw0KGgo="


def sample():
    return {
        "schemaVersion": 1, "initialized": True, "setupDismissed": True,
        "settings": {"currency": "INR", "theme": "dark", "hideBalances": False, "pinEnabled": False,
                     "pinHash": "", "pinSalt": "", "pinLength": 0, "lastBackupAt": None, "futureFlag": {"a": 1}},
        "accounts": [
            {"id": "acc_cash", "name": "Cash", "type": "cash", "openingBalance": 3200, "creditLimit": 0, "note": "n", "archived": False},
            {"id": "acc_bank", "name": "Bank", "type": "bank", "openingBalance": 64500.5, "creditLimit": 0, "note": "", "archived": False, "customField": "keep"},
        ],
        "categories": [{"id": "cat_a", "name": "Groceries", "type": "expense", "color": "#1F9D6B", "short": "GR"}],
        "transactions": [
            {"id": "tx2", "date": "2026-12-02", "time": "10:00", "type": "transfer", "amount": 50, "categoryId": "",
             "accountId": "acc_bank", "toAccountId": "acc_cash", "fee": 5, "merchant": "", "tags": [], "splits": None,
             "notes": "", "receiptId": None, "createdAt": "t", "updatedAt": "t"},
            {"id": "tx1", "date": "2026-12-01", "time": "09:00", "type": "expense", "amount": 100, "categoryId": "cat_a",
             "accountId": "acc_cash", "toAccountId": "", "fee": 0, "merchant": "Shop", "tags": ["x", "y"],
             "splits": [{"categoryId": "cat_a", "amount": 100}], "notes": "ü", "receiptId": "rcpt_1",
             "createdAt": "t", "updatedAt": "t"},
        ],
        "budgets": {"overall": {"limit": 35000, "rollover": False},
                    "categories": {"cat_a": {"limit": 7500, "rollover": True}}},
        "recurring": [{"id": "rec1", "title": "Rent", "type": "expense", "amount": 14500, "categoryId": "cat_a",
                       "accountId": "acc_bank", "frequency": "monthly", "nextDueDate": "2027-01-31", "anchorDay": 31,
                       "autoPost": True, "paused": False, "notes": ""}],
        "goals": [{"id": "g1", "name": "Laptop", "targetAmount": 65000, "savedAmount": 22000, "targetDate": "2027-01-01",
                   "accountId": "acc_bank", "notes": ""}],
        "debts": [{"id": "d1", "direction": "lent", "person": "Rahul", "amount": 2400, "paidAmount": 1000,
                   "date": "2026-11-01", "dueDate": "2026-12-20", "note": "", "settled": False,
                   "payments": [{"id": "p1", "date": "2026-11-05", "amount": 1000, "note": "upi"}]}],
        "trash": [{"id": "tx9", "date": "2026-11-01", "type": "expense", "amount": 9, "categoryId": "cat_a",
                   "accountId": "acc_cash", "deletedAt": "2026-12-01T00:00:00Z", "tags": [], "splits": None, "receiptId": None}],
    }


@pytest.fixture()
def client(tmp_path):
    with TestClient(create_app(tmp_path / "data", tmp_path / "front")) as c:
        r = c.post("/api/account/register", json={"username": "alice", "password": "password123"})
        assert r.status_code == 200
        yield c


def save(client, ledger, base=None):
    return client.put("/api/ledger", json={"ledger": ledger, "baseRevision": base})


def load(client):
    return client.get("/api/ledger").json()


def test_empty_db_returns_null_ledger(client):
    assert load(client) == {"ledger": None, "revision": 0}


def test_round_trip_preserves_everything(client):
    led = sample()
    r = save(client, led, 0)
    assert r.status_code == 200 and r.json()["revision"] == 1
    got = load(client)["ledger"]
    expected = copy.deepcopy(led)
    expected["settings"].update(pinEnabled=False, pinLength=0, pinHash="", pinSalt="")
    for key in expected:
        assert got[key] == expected[key], key  # includes order, extras, nulls, nested payments


def test_updates_deletes_and_order(client):
    led = sample()
    save(client, led)
    led["transactions"].insert(0, {**led["transactions"][1], "id": "tx3", "amount": 7})
    led["transactions"] = [t for t in led["transactions"] if t["id"] != "tx2"]
    led["accounts"][0]["name"] = "Wallet"
    led["debts"][0]["payments"].append({"id": "p2", "date": "2026-12-01", "amount": 5, "note": ""})
    led["trash"] = []
    save(client, led)
    got = load(client)["ledger"]
    assert [t["id"] for t in got["transactions"]] == ["tx3", "tx1"]
    assert got["accounts"][0]["name"] == "Wallet"
    assert [p["id"] for p in got["debts"][0]["payments"]] == ["p1", "p2"]
    assert got["trash"] == []


def test_trash_move_and_restore(client):
    led = sample()
    save(client, led)
    t = led["transactions"].pop(0)
    led["trash"].insert(0, {**t, "deletedAt": "2026-12-03T00:00:00Z"})
    save(client, led)
    got = load(client)["ledger"]
    assert got["trash"][0]["id"] == "tx2" and all(x["id"] != "tx2" for x in got["transactions"])
    led["trash"].pop(0)
    led["transactions"].insert(0, t)
    save(client, led)
    assert any(x["id"] == "tx2" for x in load(client)["ledger"]["transactions"])


def test_deleting_debt_cascades_payments(client, tmp_path):
    led = sample()
    save(client, led)
    led["debts"] = []
    save(client, led)
    con = sqlite3.connect(tmp_path / "data" / "users" / "u1.db")
    assert con.execute("SELECT COUNT(*) FROM debt_payments").fetchone()[0] == 0


def test_revision_conflict(client):
    led = sample()
    assert save(client, led, 0).json()["revision"] == 1
    assert save(client, led, 1).json()["revision"] == 2
    r = save(client, led, 1)
    assert r.status_code == 409 and r.json()["revision"] == 2


def test_failed_save_rolls_back(client):
    led = sample()
    save(client, led)
    bad = copy.deepcopy(led)
    bad["accounts"][0]["name"] = "SHOULD NOT PERSIST"
    bad["budgets"]["overall"]["limit"] = "abc"
    assert save(client, bad).status_code == 422
    got = load(client)["ledger"]
    assert got["accounts"][0]["name"] == "Cash" and load(client)["revision"] == 1


@pytest.mark.parametrize("mutate", [
    lambda l: l["transactions"][0].update(type="bogus"),
    lambda l: l["transactions"][0].update(date="yesterday"),
    lambda l: l["transactions"][0].update(amount="12"),
    lambda l: l["accounts"].append({"id": "acc_cash", "name": "dup"}),
    lambda l: l.update(transactions="nope"),
    lambda l: l["transactions"].append({"type": "expense", "date": "2026-01-01"}),
    lambda l: l["debts"][0]["payments"].append({"amount": 1}),
])
def test_validation_rejects(client, mutate):
    led = sample()
    mutate(led)
    r = client.put("/api/ledger", json={"ledger": led, "baseRevision": None})
    assert r.status_code == 422


def test_pin_fields_never_stored_in_ledger(client):
    led = sample()
    led["settings"].update(pinEnabled=True, pinHash="evil", pinSalt="s", pinLength=4)
    save(client, led)
    s = load(client)["ledger"]["settings"]
    assert s["pinEnabled"] is False and s["pinHash"] == "" and s["pinSalt"] == ""


def test_pin_flow(client):
    save(client, sample())
    assert client.put("/api/auth/pin", json={"pin": "12"}).status_code == 422
    assert client.put("/api/auth/pin", json={"pin": "1234"}).status_code == 200
    st = client.get("/api/auth/status").json()
    assert st == {"pinEnabled": True, "pinLength": 4, "authenticated": True}
    assert load(client)["ledger"]["settings"]["pinEnabled"] is True

    assert client.post("/api/auth/lock").status_code == 200
    assert client.get("/api/ledger").status_code == 401
    assert client.put("/api/ledger", json={"ledger": sample()}).status_code == 401
    assert client.get("/api/receipts").status_code == 401
    assert client.get("/api/backup/database").status_code == 401
    assert client.post("/api/auth/login", json={"pin": "0000"}).status_code == 401
    assert client.post("/api/auth/login", json={"pin": "1234"}).status_code == 200
    assert client.get("/api/ledger").status_code == 200

    assert client.delete("/api/auth/pin").status_code == 200
    assert client.get("/api/auth/status").json()["pinEnabled"] is False


def test_pin_stored_hashed(client, tmp_path):
    client.put("/api/auth/pin", json={"pin": "4321"})
    row = sqlite3.connect(tmp_path / "data" / "users" / "u1.db").execute("SELECT pin_hash, salt, iterations FROM auth").fetchone()
    assert "4321" not in row[0] and len(row[0]) == 64 and row[2] >= 100_000


def test_login_throttle(client):
    client.put("/api/auth/pin", json={"pin": "1234"})
    client.post("/api/auth/lock")
    codes = [client.post("/api/auth/login", json={"pin": "9999"}).status_code for _ in range(5)]
    assert codes == [401] * 5
    r = client.post("/api/auth/login", json={"pin": "1234"})  # correct pin, but locked out
    assert r.status_code == 429 and int(r.headers["Retry-After"]) > 0


def test_changing_pin_invalidates_old_sessions(client):
    client.put("/api/auth/pin", json={"pin": "1111"})
    other = TestClient(client.app)  # a second device: same account, own session
    assert other.post("/api/account/login", json={"username": "alice", "password": "password123"}).status_code == 200
    assert other.post("/api/auth/login", json={"pin": "1111"}).status_code == 200
    assert other.get("/api/ledger").status_code == 200
    client.put("/api/auth/pin", json={"pin": "2222"})
    r = other.get("/api/ledger")
    assert r.status_code == 401 and r.json()["detail"] == "locked"


def test_receipts(client):
    assert client.put("/api/receipts/rcpt_1", json={"dataUrl": PNG}).status_code == 200
    assert client.get("/api/receipts/rcpt_1").json() == {"dataUrl": PNG}
    assert client.get("/api/receipts").json() == {"rcpt_1": PNG}
    assert client.put("/api/receipts/rcpt_2", json={"dataUrl": "data:text/html;base64,AAAA"}).status_code == 422
    assert client.put("/api/receipts/bad id!", json={"dataUrl": PNG}).status_code in (404, 422)
    assert client.delete("/api/receipts/rcpt_1").status_code == 200
    assert client.get("/api/receipts/rcpt_1").status_code == 404


def test_snapshot(client):
    assert client.get("/api/snapshot").json() == {"snapshot": None}
    client.put("/api/snapshot", json={"data": {"a": 1}})
    snap = client.get("/api/snapshot").json()["snapshot"]
    assert snap["data"] == {"a": 1} and snap["savedAt"]
    client.delete("/api/snapshot")
    assert client.get("/api/snapshot").json()["snapshot"] is None


def test_diagnostics_and_backup(client):
    save(client, sample())
    d = client.get("/api/diagnostics").json()
    assert d["transactions"] == 2 and d["trash"] == 1 and d["revision"] == 1
    r = client.get("/api/backup/database")
    assert r.status_code == 200 and r.content.startswith(b"SQLite format 3")


def test_unknown_api_route_is_json_404(client):
    r = client.get("/api/nope")
    assert r.status_code == 404 and r.json()["detail"]


def test_security_headers(client):
    r = client.get("/api/health")
    assert r.headers["x-content-type-options"] == "nosniff" and r.headers["cache-control"] == "no-store"


def test_static_frontend_served(tmp_path):
    front = tmp_path / "f"
    front.mkdir()
    (front / "index.html").write_text("<h1>hi</h1>")
    with TestClient(create_app(tmp_path / "d", front)) as c:
        r = c.get("/")
        assert r.status_code == 200 and "hi" in r.text and r.headers["cache-control"] == "no-cache"


def test_real_frontend_is_served(tmp_path):
    from app.main import BASE_DIR
    with TestClient(create_app(tmp_path / "d")) as c:
        assert c.get("/").status_code == 200
        js = c.get("/js/storage.js")
        assert js.status_code == 200 and "/api" in js.text
        assert c.get("/sw.js").status_code == 404  # offline cache removed in server build
        assert (BASE_DIR / "frontend" / "js" / "calc.js").exists()


def test_host_header_allow_list(client):
    assert client.get("/api/health", headers={"host": "evil.example.com"}).status_code == 400


def test_parallel_login_attempts_are_capped(client):
    from concurrent.futures import ThreadPoolExecutor
    client.put("/api/auth/pin", json={"pin": "1234"})
    client.post("/api/auth/lock")
    with ThreadPoolExecutor(20) as ex:
        codes = list(ex.map(lambda _: client.post("/api/auth/login", json={"pin": "0000"}).status_code, range(20)))
    assert codes.count(401) <= 5 and codes.count(429) >= 15


def test_ledger_read_returns_consistent_revision(client):
    save(client, sample())
    d = load(client)
    assert d["revision"] == 1 and d["ledger"]["accounts"]


# ------------------------------------------------------------------ accounts
CREDS = {"username": "bob", "password": "hunter2hunter2"}


def test_api_requires_account_login(tmp_path):
    with TestClient(create_app(tmp_path / "d", tmp_path / "f")) as c:
        for path in ["/api/ledger", "/api/receipts", "/api/snapshot", "/api/backup/database",
                     "/api/auth/status", "/api/diagnostics"]:
            r = c.get(path)
            assert r.status_code == 401 and r.json()["detail"] == "auth_required", path
        assert c.put("/api/ledger", json={"ledger": sample()}).status_code == 401
        assert c.get("/api/account/me").json() == {"authenticated": False, "username": None, "registrationOpen": True}


def test_register_login_logout(tmp_path):
    with TestClient(create_app(tmp_path / "d", tmp_path / "f")) as c:
        assert c.post("/api/account/register", json=CREDS).status_code == 200
        assert c.get("/api/account/me").json()["username"] == "bob"
        assert c.post("/api/account/logout").status_code == 200
        assert c.get("/api/account/me").json()["authenticated"] is False
        assert c.post("/api/account/login", json={**CREDS, "password": "wrong-password"}).status_code == 401
        assert c.post("/api/account/login", json={"username": "nobody", "password": "whatever123"}).status_code == 401
        assert c.post("/api/account/login", json={"username": "BOB", "password": CREDS["password"]}).status_code == 200
        assert c.get("/api/ledger").status_code == 200


@pytest.mark.parametrize("creds", [
    {"username": "ab", "password": "password123"},
    {"username": "bad name!", "password": "password123"},
    {"username": "carol", "password": "short"},
])
def test_register_validation(tmp_path, creds):
    with TestClient(create_app(tmp_path / "d", tmp_path / "f")) as c:
        assert c.post("/api/account/register", json=creds).status_code == 422


def test_duplicate_username_rejected_case_insensitive(tmp_path):
    with TestClient(create_app(tmp_path / "d", tmp_path / "f")) as c:
        assert c.post("/api/account/register", json=CREDS).status_code == 200
        assert c.post("/api/account/register", json={**CREDS, "username": "BOB"}).status_code == 409


def test_users_data_is_isolated(tmp_path):
    app = create_app(tmp_path / "d", tmp_path / "f")
    with TestClient(app) as a, TestClient(app) as b:
        a.post("/api/account/register", json={"username": "alice", "password": "password123"})
        b.post("/api/account/register", json={"username": "bobby", "password": "password123"})
        assert a.put("/api/ledger", json={"ledger": sample(), "baseRevision": 0}).status_code == 200
        a.put("/api/receipts/rcpt_1", json={"dataUrl": PNG})
        assert b.get("/api/ledger").json() == {"ledger": None, "revision": 0}
        assert b.get("/api/receipts").json() == {}
        assert b.get("/api/receipts/rcpt_1").status_code == 404
        assert len(a.get("/api/ledger").json()["ledger"]["transactions"]) == 2


def test_password_is_hashed(tmp_path):
    with TestClient(create_app(tmp_path / "d", tmp_path / "f")) as c:
        c.post("/api/account/register", json=CREDS)
    row = sqlite3.connect(tmp_path / "d" / "auth.db").execute("SELECT password_hash, iterations FROM users").fetchone()
    assert CREDS["password"] not in row[0] and len(row[0]) == 64 and row[1] >= 100_000


def test_change_password(tmp_path):
    app = create_app(tmp_path / "d", tmp_path / "f")
    with TestClient(app) as c, TestClient(app) as other:
        c.post("/api/account/register", json=CREDS)
        other.post("/api/account/login", json=CREDS)
        assert c.put("/api/account/password", json={"currentPassword": "nope-nope", "newPassword": "brand-new-pass"}).status_code == 403
        assert c.put("/api/account/password", json={"currentPassword": CREDS["password"], "newPassword": "short"}).status_code == 422
        assert c.put("/api/account/password", json={"currentPassword": CREDS["password"], "newPassword": "brand-new-pass"}).status_code == 200
        assert c.get("/api/ledger").status_code == 200
        assert other.get("/api/ledger").status_code == 401
        c.post("/api/account/logout")
        assert c.post("/api/account/login", json=CREDS).status_code == 401
        assert c.post("/api/account/login", json={**CREDS, "password": "brand-new-pass"}).status_code == 200


def test_delete_account_removes_everything(tmp_path):
    with TestClient(create_app(tmp_path / "d", tmp_path / "f")) as c:
        c.post("/api/account/register", json=CREDS)
        c.put("/api/ledger", json={"ledger": sample()})
        assert (tmp_path / "d" / "users" / "u1.db").exists()
        assert c.request("DELETE", "/api/account", json={"password": "wrong-pass"}).status_code == 403
        assert c.request("DELETE", "/api/account", json={"password": CREDS["password"]}).status_code == 200
        assert not (tmp_path / "d" / "users" / "u1.db").exists()
        assert c.get("/api/ledger").status_code == 401
        assert c.post("/api/account/login", json=CREDS).status_code == 401


def test_registration_can_be_closed(tmp_path):
    with TestClient(create_app(tmp_path / "d", tmp_path / "f", allow_registration=False)) as c:
        assert c.post("/api/account/register", json=CREDS).status_code == 403
        assert c.get("/api/account/me").json()["registrationOpen"] is False


def test_account_login_throttle(tmp_path):
    with TestClient(create_app(tmp_path / "d", tmp_path / "f")) as c:
        c.post("/api/account/register", json=CREDS)
        c.post("/api/account/logout")
        codes = [c.post("/api/account/login", json={**CREDS, "password": "wrong-password"}).status_code for _ in range(5)]
        assert codes == [401] * 5
        assert c.post("/api/account/login", json=CREDS).status_code == 429


def test_backup_download_strips_pin(client, tmp_path):
    client.put("/api/auth/pin", json={"pin": "1234"})
    r = client.get("/api/backup/database")
    f = tmp_path / "dl.db"
    f.write_bytes(r.content)
    assert sqlite3.connect(f).execute("SELECT COUNT(*) FROM auth").fetchone()[0] == 0
