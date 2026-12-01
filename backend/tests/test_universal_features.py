from __future__ import annotations

from decimal import Decimal
from uuid import UUID

import pytest

from app.core.security import CurrentUser, get_current_user
from app.main import app
from tests.conftest import USER_A, USER_B, USER_C


@pytest.fixture
def set_actor():
    def _set(user_id: UUID, email: str | None = None, full_name: str | None = None):
        email_map = {
            USER_A: ("a@example.com", "Alice"),
            USER_B: ("b@example.com", "Bob"),
            USER_C: ("c@example.com", "Charlie"),
        }
        default_email, default_name = email_map.get(user_id, (f"{str(user_id)[:8]}@example.com", "Member"))
        actor = CurrentUser(
            id=user_id,
            email=email or default_email,
            full_name=full_name or default_name,
        )
        app.dependency_overrides[get_current_user] = lambda: actor

    return _set


def test_universal_group_budget_sync_and_permissions(client, seed_users, set_actor):
    set_actor(USER_A)
    res = client.post(
        "/api/v1/groups",
        json={
            "name": "Flat 4B Expenses",
            "type": "Home",
            "currency": "USD",
            "description": "Shared apartment",
            "budget": "2500.00",
        },
    )
    assert res.status_code == 201, res.text
    group = res.json()
    gid = group["id"]
    assert Decimal(str(group["budget"])) == Decimal("2500.00")

    ov = client.get(f"/api/v1/groups/{gid}/overview")
    assert ov.status_code == 200
    assert Decimal(str(ov.json()["budget"])) == Decimal("2500.00")

    # Add USER_B as member and USER_C as admin
    add_res = client.post(f"/api/v1/groups/{gid}/members/batch", json={"names": ["Bob", "Charlie"]})
    assert add_res.status_code == 201
    # Register real membership rows via test invite acceptance
    from app.models import GroupMember
    from tests.conftest import TestingSessionLocal

    with TestingSessionLocal() as session:
        session.query(GroupMember).filter(GroupMember.group_id == UUID(gid), GroupMember.is_placeholder.is_(True)).delete()
        session.add(GroupMember(group_id=UUID(gid), user_id=USER_B, email="b@example.com", role="member", status="active"))
        session.add(GroupMember(group_id=UUID(gid), user_id=USER_C, email="c@example.com", role="admin", status="active"))
        session.commit()

    # Omitting budget in PATCH /groups/{id} preserves existing budget
    patch_keep = client.patch(
        f"/api/v1/groups/{gid}",
        json={"name": "Flat 4B Monthly", "type": "Home", "currency": "USD", "description": "Updated"},
    )
    assert patch_keep.status_code == 200
    assert Decimal(str(patch_keep.json()["budget"])) == Decimal("2500.00")

    # Regular member cannot change budget
    set_actor(USER_B)
    member_try = client.patch(f"/api/v1/groups/{gid}/budget", json={"budget": "1000.00"})
    assert member_try.status_code == 403

    # Admin can update budget
    set_actor(USER_C)
    admin_try = client.patch(f"/api/v1/groups/{gid}/budget", json={"budget": "3200.50"})
    assert admin_try.status_code == 200, admin_try.text
    assert Decimal(str(admin_try.json()["budget"])) == Decimal("3200.50")

    # Owner can clear budget to null
    set_actor(USER_A)
    clear_res = client.patch(f"/api/v1/groups/{gid}/budget", json={"budget": None})
    assert clear_res.status_code == 200
    assert clear_res.json()["budget"] is None


def test_trip_and_group_budget_stay_in_sync(client, seed_users, set_actor):
    set_actor(USER_A)
    res = client.post(
        "/api/v1/groups",
        json={"name": "Alps Roadtrip", "type": "Trip", "currency": "EUR", "budget": "1500.00"},
    )
    assert res.status_code == 201
    gid = res.json()["id"]

    # Create trip without specifying budget -> trip inherits group budget
    trip_res = client.post(f"/api/v1/groups/{gid}/trip", json={"notes": "Scenic route"})
    assert trip_res.status_code == 201, trip_res.text
    assert Decimal(str(trip_res.json()["budget"])) == Decimal("1500.00")

    # Updating trip budget syncs back to group overview budget
    trip_up = client.patch(f"/api/v1/groups/{gid}/trip", json={"notes": "Extended", "budget": "2100.00"})
    assert trip_up.status_code == 200
    ov = client.get(f"/api/v1/groups/{gid}/overview")
    assert Decimal(str(ov.json()["budget"])) == Decimal("2100.00")


def test_universal_expense_categories_and_notes(client, seed_users, set_actor):
    set_actor(USER_A)
    gid = client.post(
        "/api/v1/groups",
        json={"name": "Office Supplies", "type": "Office", "currency": "USD"},
    ).json()["id"]

    for category in ("Groceries", "Utilities", "Supplies", "Tickets"):
        exp_res = client.post(
            f"/api/v1/groups/{gid}/expenses",
            json={
                "title": f"{category} item",
                "amount": "45.00",
                "paid_by": str(USER_A),
                "split_type": "Equal",
                "category": category,
                "notes": f"Receipt note for {category}",
                "splits": [{"user_id": str(USER_A), "value": 1}],
            },
        )
        assert exp_res.status_code == 201, exp_res.text
        body = exp_res.json()
        assert body["category"] == category
        assert body["notes"] == f"Receipt note for {category}"

    listed = client.get(f"/api/v1/groups/{gid}/expenses")
    assert listed.status_code == 200
    assert len(listed.json()) == 4
    first_id = listed.json()[0]["id"]

    # Edit notes -> whitespace clears notes cleanly
    edit_res = client.put(
        f"/api/v1/expenses/{first_id}",
        json={
            "title": "Updated supply run",
            "amount": "50.00",
            "paid_by": str(USER_A),
            "split_type": "Equal",
            "category": "Supplies",
            "notes": "   ",
            "splits": [{"user_id": str(USER_A), "value": 1}],
        },
    )
    assert edit_res.status_code == 200
    assert edit_res.json()["notes"] is None


def test_ownership_transfer_and_old_owner_leave(client, seed_users, set_actor):
    set_actor(USER_A)
    gid = client.post(
        "/api/v1/groups",
        json={"name": "Club House", "type": "Friends", "currency": "USD"},
    ).json()["id"]

    # Add placeholder member + active registered member USER_B
    ph_res = client.post(f"/api/v1/groups/{gid}/members/batch", json={"names": ["Guest Member"]})
    assert ph_res.status_code == 201
    placeholder_uid = ph_res.json()[0]["user_id"]

    from app.models import GroupMember
    from tests.conftest import TestingSessionLocal

    with TestingSessionLocal() as session:
        session.add(GroupMember(group_id=UUID(gid), user_id=USER_B, email="b@example.com", role="member", status="active"))
        session.commit()

    # Placeholder cannot receive ownership
    bad_ph = client.post(
        f"/api/v1/groups/{gid}/transfer-ownership",
        json={"new_owner_id": str(placeholder_uid)},
    )
    assert bad_ph.status_code == 400

    # Self-transfer rejected
    bad_self = client.post(
        f"/api/v1/groups/{gid}/transfer-ownership",
        json={"new_owner_id": str(USER_A)},
    )
    assert bad_self.status_code == 400

    # Non-owner cannot transfer
    set_actor(USER_B)
    bad_perm = client.post(
        f"/api/v1/groups/{gid}/transfer-ownership",
        json={"new_owner_id": str(USER_B)},
    )
    assert bad_perm.status_code == 403

    # Owner transfers to USER_B -> old owner becomes admin and can leave cleanly
    set_actor(USER_A)
    ok = client.post(
        f"/api/v1/groups/{gid}/transfer-ownership",
        json={"new_owner_id": str(USER_B)},
    )
    assert ok.status_code == 200, ok.text
    settings = ok.json()
    assert UUID(settings["owner_id"]) == USER_B
    assert settings["is_owner"] is False
    assert settings["role"] == "admin"

    leave = client.post(f"/api/v1/groups/{gid}/leave")
    assert leave.status_code == 204


def test_partial_settled_equal_rebalance_and_expense_activity_audit_log(client, seed_users, set_actor):
    import importlib.util
    from pathlib import Path
    from uuid import uuid4
    from app.models import Expense, ExpenseSplit, GroupMember, Settlement
    from tests.conftest import TestingSessionLocal

    mig_path = Path(__file__).resolve().parents[1] / "alembic" / "versions" / "0017_rebalance_partial_and_activity.py"
    spec = importlib.util.spec_from_file_location("mig0017", mig_path)
    assert spec and spec.loader
    mig0017 = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mig0017)

    set_actor(USER_A)
    gid = client.post(
        "/api/v1/groups",
        json={"name": "Mangalore Test", "type": "Trip", "currency": "INR"},
    ).json()["id"]

    with TestingSessionLocal() as session:
        session.add(GroupMember(group_id=UUID(gid), user_id=USER_B, email="b@example.com", role="member", status="active"))
        session.add(GroupMember(group_id=UUID(gid), user_id=USER_C, email="c@example.com", role="member", status="active"))
        session.commit()

        # Simulate historical skewed Equal splits where USER_B settled to zero,
        # while USER_A & USER_C remained unsettled with 0.04 skew on Shashikala-equivalent USER_C.
        exp_id = uuid4()
        session.add(
            Expense(
                id=exp_id,
                group_id=UUID(gid),
                title="Skewed Dinner",
                amount=Decimal("100.00"),
                paid_by=USER_A,
                split_type="Equal",
                category="Food",
            )
        )
        session.flush()
        session.add_all(
            [
                ExpenseSplit(expense_id=exp_id, user_id=USER_A, amount=Decimal("33.32")),
                ExpenseSplit(expense_id=exp_id, user_id=USER_B, amount=Decimal("33.32")),
                ExpenseSplit(expense_id=exp_id, user_id=USER_C, amount=Decimal("33.36")),
            ]
        )
        session.add(
            Settlement(
                group_id=UUID(gid),
                from_user_id=USER_B,
                to_user_id=USER_A,
                amount=Decimal("33.32"),
                note="Settled old share",
                created_by=USER_B,
            )
        )
        session.commit()

        mig0017._rebalance_partially_settled_groups(session.connection())
        session.commit()

    fin = client.get(f"/api/v1/groups/{gid}/financial").json()
    bal_map = {UUID(b["user_id"]): Decimal(str(b["net_balance"])) for b in fin["balances"]}
    owed_map = {UUID(b["user_id"]): Decimal(str(b["total_owed"])) for b in fin["balances"]}

    # Settled USER_B remains untouched at exact 0.00 net balance
    assert bal_map[USER_B] == Decimal("0.00")
    assert owed_map[USER_B] == Decimal("33.32")
    # Remaining 100.00 - 33.32 = 66.68 divides EXACTLY equally -> 33.34 each!
    assert owed_map[USER_A] == Decimal("33.34")
    assert owed_map[USER_C] == Decimal("33.34")

    # Verify Activity log tracks add -> edit -> delete persistently
    created = client.post(
        f"/api/v1/groups/{gid}/expenses",
        json={
            "title": "Boat Tickets",
            "amount": "500.00",
            "paid_by": str(USER_A),
            "split_type": "Equal",
            "category": "Tickets",
            "splits": [
                {"user_id": str(USER_A), "value": 1},
                {"user_id": str(USER_C), "value": 1},
            ],
        },
    )
    assert created.status_code == 201
    created_exp_id = created.json()["id"]

    edited = client.put(
        f"/api/v1/expenses/{created_exp_id}",
        json={
            "title": "Ferry Tickets",
            "amount": "650.00",
            "paid_by": str(USER_A),
            "split_type": "Equal",
            "category": "Tickets",
            "splits": [
                {"user_id": str(USER_A), "value": 1},
                {"user_id": str(USER_C), "value": 1},
            ],
        },
    )
    assert edited.status_code == 200

    deleted = client.delete(f"/api/v1/expenses/{created_exp_id}")
    assert deleted.status_code == 204

    hist = client.get(f"/api/v1/groups/{gid}/history").json()
    acts = hist["activities"]
    actions = [a["action"] for a in acts]
    assert actions == ["deleted", "edited", "created"]
    assert acts[0]["title"] == "Ferry Tickets"
    assert Decimal(str(acts[0]["amount"])) == Decimal("650.00")
    assert Decimal(str(acts[1]["previous_amount"])) == Decimal("500.00")
    assert acts[1]["previous_title"] == "Boat Tickets"

    ov = client.get(f"/api/v1/groups/{gid}/overview").json()
    assert len(ov["recent_activities"]) >= 3
    assert ov["recent_activities"][0]["action"] == "deleted"

