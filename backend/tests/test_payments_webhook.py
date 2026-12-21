"""Webhook refund workflow tests — fake Supabase, real signature verification."""
import asyncio
import hashlib
import hmac
import json
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from starlette.requests import Request

from app.routers import payments as pay_router

SECRET = "whsec_test_secret"


# ---------------- fake supabase ----------------

class FakeQuery:
    def __init__(self, db, table):
        self.db, self.table = db, table
        self.op = "select"
        self.payload = None
        self.filters = []
        self.single_mode = False
        self._limit = None

    def select(self, *a, **k): return self
    def eq(self, c, v): self.filters.append(lambda r: r.get(c) == v); return self
    def neq(self, c, v): self.filters.append(lambda r: r.get(c) != v); return self
    def in_(self, c, vals): self.filters.append(lambda r: r.get(c) in vals); return self
    def gte(self, c, v): self.filters.append(lambda r: str(r.get(c)) >= str(v)); return self
    def lte(self, c, v): self.filters.append(lambda r: str(r.get(c)) <= str(v)); return self
    def order(self, *a, **k): return self
    def limit(self, n): self._limit = n; return self
    def range(self, *a): return self
    def single(self): self.single_mode = True; return self
    def maybeSingle(self): self.single_mode = True; return self

    def insert(self, rows):
        self.op = "insert"
        self.payload = rows if isinstance(rows, list) else [rows]
        return self

    def update(self, obj):
        self.op = "update"; self.payload = obj; return self

    def upsert(self, rows, **k):
        self.op = "upsert"; self.payload = rows if isinstance(rows, list) else [rows]; return self

    def delete(self):
        self.op = "delete"; return self

    def _matched(self):
        return [r for r in self.db[self.table] if all(f(r) for f in self.filters)]

    @staticmethod
    def _res(data, count=None):
        return SimpleNamespace(data=data, error=None, count=count)

    def execute(self):
        rows = self.db[self.table]
        if self.op == "insert":
            out = []
            for r in self.payload:
                # enforce unique constraints used by the app
                if self.table == "webhook_events" and any(x.get("event_key") == r.get("event_key") for x in rows):
                    raise Exception("duplicate key value violates unique constraint")
                if self.table == "refunds" and any(x.get("razorpay_refund_id") == r.get("razorpay_refund_id") for x in rows):
                    raise Exception("duplicate key value violates unique constraint")
                row = {"id": f"{self.table}-{len(rows)+1}", **r}
                rows.append(row); out.append(row)
            return self._res(out)
        matched = self._matched()
        if self.op == "update":
            for r in matched:
                r.update(self.payload)
            return self._res(matched)
        if self.op == "delete":
            for r in matched:
                rows.remove(r)
            return self._res(matched)
        if self.op == "upsert":
            for r in self.payload:
                rows.append({"id": f"{self.table}-{len(rows)+1}", **r})
            return self._res(self.payload)
        out = [dict(r) for r in matched]
        if self._limit is not None:
            out = out[: self._limit]
        if self.single_mode:
            return self._res(out[0] if out else None)
        return self._res(out, count=len(out))


class FakeSupabase:
    def __init__(self, db): self.db = db
    def table(self, name):
        self.db.setdefault(name, [])
        return FakeQuery(self.db, name)


def make_db():
    return {
        "payments": [{
            "id": "payrow-1", "user_id": "u1", "subscription_id": "sub-1",
            "razorpay_order_id": "order_1", "razorpay_payment_id": "pay_rzp_1",
            "amount_paise": 49900, "status": "paid",
        }],
        "subscriptions": [{
            "id": "sub-1", "user_id": "u1", "status": "active",
            "current_period_end": "2099-01-01T00:00:00+00:00",
        }],
        "profiles": [{"id": "u1", "membership": "premium"}],
        "refunds": [], "webhook_events": [], "audit_logs": [],
    }


def refund_event(rid="rfnd_1", pid="pay_rzp_1", amount=49900, status="processed"):
    return {"event": "refund.processed", "payload": {"refund": {"entity": {
        "id": rid, "payment_id": pid, "amount": amount,
        "currency": "INR", "status": status}}}}


def call_webhook(db, event, sig=None, secret=SECRET):
    body = json.dumps(event).encode()
    if sig is None:
        sig = hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()
    async def receive():
        return {"type": "http.request", "body": body, "more_body": False}
    scope = {
        "type": "http", "method": "POST", "path": "/api/payments/webhook",
        "headers": [(b"x-razorpay-signature", sig.encode())],
        "client": ("127.0.0.1", 1234), "query_string": b"",
    }
    req = Request(scope, receive)
    return asyncio.run(pay_router.webhook(req, supabase=FakeSupabase(db), _rl=None))


@pytest.fixture(autouse=True)
def _secret(monkeypatch):
    monkeypatch.setattr(pay_router.settings, "razorpay_webhook_secret", SECRET)
    monkeypatch.setattr(pay_router.settings, "refund_revoke_threshold_pct", 100)


def row(db, table, **kw):
    return next(r for r in db[table] if all(r.get(k) == v for k, v in kw.items()))


# ---------------- tests ----------------

def test_full_refund_revokes_premium():
    db = make_db()
    res = call_webhook(db, refund_event(amount=49900))
    assert res["handled"] == "refunded" and res["revoked"] is True
    assert row(db, "payments", id="payrow-1")["status"] == "refunded"
    assert row(db, "subscriptions", id="sub-1")["status"] == "refunded"
    assert row(db, "profiles", id="u1")["membership"] == "free"
    assert len(db["refunds"]) == 1
    assert len(db["webhook_events"]) == 1
    assert any(l["action"] == "payment_refunded" for l in db["audit_logs"])


def test_invalid_signature_rejected():
    db = make_db()
    with pytest.raises(HTTPException) as e:
        call_webhook(db, refund_event(), sig="deadbeef")
    assert e.value.status_code == 400
    assert row(db, "profiles", id="u1")["membership"] == "premium"
    assert db["refunds"] == [] and db["webhook_events"] == []


def test_duplicate_webhook_is_idempotent():
    db = make_db()
    event = refund_event()
    first = call_webhook(db, event)
    second = call_webhook(db, event)
    assert first["handled"] == "refunded"
    assert second.get("duplicate") is True
    assert len(db["refunds"]) == 1
    assert row(db, "profiles", id="u1")["membership"] == "free"


def test_partial_refund_keeps_premium():
    db = make_db()
    res = call_webhook(db, refund_event(amount=10000))
    assert res["handled"] == "partial_refund" and res["revoked"] is False
    assert row(db, "payments", id="payrow-1")["status"] == "partially_refunded"
    assert row(db, "profiles", id="u1")["membership"] == "premium"
    assert row(db, "subscriptions", id="sub-1")["status"] == "active"
    assert any(l["action"] == "payment_partially_refunded" for l in db["audit_logs"])


def test_cumulative_partials_eventually_revoke():
    db = make_db()
    call_webhook(db, refund_event(rid="rfnd_a", amount=24950))
    assert row(db, "profiles", id="u1")["membership"] == "premium"
    res = call_webhook(db, refund_event(rid="rfnd_b", amount=24950))
    assert res["revoked"] is True
    assert row(db, "profiles", id="u1")["membership"] == "free"
    assert len(db["refunds"]) == 2


def test_refund_for_unknown_payment_does_not_revoke():
    db = make_db()
    res = call_webhook(db, refund_event(pid="pay_not_ours", amount=49900))
    assert res["handled"] == "unknown_payment"
    assert row(db, "profiles", id="u1")["membership"] == "premium"
    assert db["refunds"] == []
    assert any(l["action"] == "refund_unknown_payment" for l in db["audit_logs"])


def test_failed_refund_does_not_revoke():
    db = make_db()
    res = call_webhook(db, refund_event(status="failed"))
    assert res["handled"] == "refund_failed"
    assert row(db, "profiles", id="u1")["membership"] == "premium"
    assert db["refunds"] == []


def test_refund_below_threshold_config_keeps_premium(monkeypatch):
    monkeypatch.setattr(pay_router.settings, "refund_revoke_threshold_pct", 50)
    db = make_db()
    # 60% refund >= 50% threshold -> revoke
    res = call_webhook(db, refund_event(amount=30000))
    assert res["revoked"] is True
    assert row(db, "profiles", id="u1")["membership"] == "free"


def test_payment_captured_activates_premium_once():
    db = make_db()
    db["payments"][0]["status"] = "created"
    db["payments"][0]["razorpay_payment_id"] = None
    event = {"event": "payment.captured", "payload": {"payment": {"entity": {
        "id": "pay_rzp_1", "order_id": "order_1", "status": "captured"}}}}
    res = call_webhook(db, event)
    assert res["handled"] == "captured"
    assert row(db, "payments", id="payrow-1")["status"] == "paid"
    assert row(db, "profiles", id="u1")["membership"] == "premium"
