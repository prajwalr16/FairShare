from __future__ import annotations

from datetime import datetime, timedelta, timezone
from decimal import Decimal
from types import SimpleNamespace
from uuid import UUID, uuid4

import jwt
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from fastapi.testclient import TestClient
from slowapi.errors import RateLimitExceeded

from app.core import security
from app.core.rate_limit import get_request_identifier, limiter
from app.core.security import CurrentUser, get_current_user
from app.main import app
from app.models import GroupMember, PushToken, User
from app.services.notification_service import notify_family_settlement_batch
from tests.conftest import USER_A, USER_B, USER_C, TestingSessionLocal


def _make_es256_token(private_key, sub: str) -> str:
    now = datetime.now(timezone.utc)
    return jwt.encode(
        {
            "iss": "https://example.supabase.co/auth/v1",
            "aud": "authenticated",
            "exp": int((now + timedelta(minutes=10)).timestamp()),
            "iat": int(now.timestamp()),
            "sub": sub,
            "role": "authenticated",
            "email": f"{sub[:8]}@example.com",
        },
        private_key,
        algorithm="ES256",
        headers={"kid": "kid-1"},
    )


def test_rate_limit_ignores_forged_authorization_headers_and_keys_verified_sub(monkeypatch):
    private_key = ec.generate_private_key(ec.SECP256R1())
    public_key = private_key.public_key()

    class FakeKey:
        key = public_key

    class FakeJWKClient:
        def get_signing_key_from_jwt(self, token):
            return FakeKey()

    monkeypatch.setattr(security, "_get_jwks_client", lambda: FakeJWKClient())
    monkeypatch.setattr(
        security,
        "get_settings",
        lambda: SimpleNamespace(supabase_url="https://example.supabase.co"),
    )

    test_app = FastAPI()
    test_app.state.limiter = limiter

    @test_app.exception_handler(RateLimitExceeded)
    async def _rl_handler(request: Request, exc: RateLimitExceeded):
        return JSONResponse(status_code=429, content={"detail": "rate limited"})

    @test_app.get("/rl-check")
    @limiter.limit("2/minute")
    def _rl_check(request: Request):
        return {"id": get_request_identifier(request)}

    rl_client = TestClient(test_app)

    # Rotating bogus Bearer tokens must share the same client IP bucket and trigger 429 on 3rd call.
    r1 = rl_client.get("/rl-check", headers={"Authorization": "Bearer forged-random-1"})
    r2 = rl_client.get("/rl-check", headers={"Authorization": "Bearer forged-random-2"})
    r3 = rl_client.get("/rl-check", headers={"Authorization": "Bearer forged-random-3"})
    assert r1.status_code == 200
    assert r2.status_code == 200
    assert r3.status_code == 429
    assert not r1.json()["id"].startswith("user:")

    # Valid verified JWT tokens isolate cleanly by verified user subject.
    uid1 = str(uuid4())
    uid2 = str(uuid4())
    vr1 = rl_client.get("/rl-check", headers={"Authorization": f"Bearer {_make_es256_token(private_key, uid1)}"})
    vr2 = rl_client.get("/rl-check", headers={"Authorization": f"Bearer {_make_es256_token(private_key, uid2)}"})
    assert vr1.status_code == 200
    assert vr2.status_code == 200
    assert vr1.json()["id"] == f"user:{uid1}"
    assert vr2.json()["id"] == f"user:{uid2}"


def test_checklist_blocks_viewer_group_mutations_private_toggles_and_foreign_assignee(client, seed_users):
    group_res = client.post("/api/v1/groups", json={"name": "Sec Check", "type": "Trip", "currency": "INR"})
    assert group_res.status_code == 201
    gid = group_res.json()["id"]

    # Add USER_B as member and promote/demote to viewer.
    client.post(f"/api/v1/groups/{gid}/members/invite", json={"email": "b@example.com"})
    role_res = client.patch(f"/api/v1/groups/{gid}/members/{USER_B}/role", json={"role": "viewer"})
    assert role_res.status_code == 200

    # Creating a group checklist item assigned to a non-member (USER_C) returns 400 (not 500).
    bad_assign = client.post(
        f"/api/v1/groups/{gid}/checklists",
        json={"title": "Tent", "category": "Gear", "scope": "group", "assigned_to": str(USER_C)},
    )
    assert bad_assign.status_code == 400

    # Create valid group item and owner-private personal item.
    group_item = client.post(
        f"/api/v1/groups/{gid}/checklists",
        json={"title": "Group Lantern", "category": "Gear", "scope": "group"},
    ).json()["id"]
    private_item = client.post(
        f"/api/v1/groups/{gid}/checklists",
        json={"title": "Passport PIN", "category": "Documents", "scope": "personal", "is_private": True},
    ).json()["id"]

    # Switch current user to viewer USER_B.
    app.dependency_overrides[get_current_user] = lambda: CurrentUser(id=USER_B, email="b@example.com", full_name="B")

    # Viewer cannot toggle group item status or assign group items.
    assert client.patch(f"/api/v1/groups/{gid}/checklists/{group_item}/toggle").status_code == 403
    assert client.patch(
        f"/api/v1/groups/{gid}/checklists/{group_item}/assign",
        json={"assigned_to": str(USER_B)},
    ).status_code == 403

    # Viewer cannot toggle another user's private item.
    assert client.patch(f"/api/v1/groups/{gid}/checklists/{private_item}/toggle").status_code == 403


def test_family_settlement_notification_coalesces_per_recipient(client, seed_users, monkeypatch):
    group_res = client.post("/api/v1/groups", json={"name": "Notify Trip", "type": "Trip", "currency": "USD"})
    assert group_res.status_code == 201
    gid = group_res.json()["id"]

    session = TestingSessionLocal()
    session.add_all([
        PushToken(user_id=USER_B, token="ExponentPushToken[user-b]", platform="android"),
        PushToken(user_id=USER_C, token="ExponentPushToken[user-c]", platform="ios"),
    ])
    session.commit()

    sent_batches: list[list[dict]] = []
    monkeypatch.setattr(
        "app.services.notification_service._send_expo_batch",
        lambda msgs: sent_batches.append(msgs),
    )

    fake_rows = [
        SimpleNamespace(to_user_id=USER_B, amount=Decimal("10.00"), paid_by_name="Alice", family_from_name="Fam A"),
        SimpleNamespace(to_user_id=USER_B, amount=Decimal("15.50"), paid_by_name="Alice", family_from_name="Fam A"),
        SimpleNamespace(to_user_id=USER_C, amount=Decimal("20.00"), paid_by_name="Alice", family_from_name="Fam A"),
    ]
    notify_family_settlement_batch(session, UUID(gid), "Alice", fake_rows)
    session.close()

    assert len(sent_batches) == 1
    msgs = {m["to"]: m["body"] for m in sent_batches[0]}
    assert msgs["ExponentPushToken[user-b]"] == "Alice paid you USD 25.50"
    assert msgs["ExponentPushToken[user-c]"] == "Alice paid you USD 20.00"


def test_ensure_user_email_collision_returns_409(seed_users):
    session = TestingSessionLocal()
    conflicting = CurrentUser(id=uuid4(), email="a@example.com", full_name="Other")
    try:
        security.ensure_user(session, conflicting)
    except Exception as exc:
        assert getattr(exc, "status_code", None) == 409
    else:
        raise AssertionError("Expected 409 conflict on duplicate email across different user UUIDs")
    finally:
        session.close()
