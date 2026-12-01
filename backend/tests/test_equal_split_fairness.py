from __future__ import annotations

import importlib.util
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path
from uuid import uuid4

from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.models import Base, Expense, ExpenseSplit, Group, GroupMember, Settlement, User
from tests.conftest import USER_A, USER_B, USER_C, TestingSessionLocal

_MIGRATION_PATH = (
    Path(__file__).resolve().parents[1]
    / "alembic"
    / "versions"
    / "0014_rebalance_equal_splits.py"
)
_SPEC = importlib.util.spec_from_file_location("migration_0014", _MIGRATION_PATH)
assert _SPEC is not None and _SPEC.loader is not None
_MIGRATION_0014 = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(_MIGRATION_0014)


def test_api_equal_expenses_never_accumulate_paisa_drift(client, seed_users):
    # Create 4 additional users (7 total: 1 creditor + 6 family debtors matching the bug scenario).
    session = TestingSessionLocal()
    extra_users = [
        User(id=uuid4(), email="d@example.com", full_name="Nagalakshmi"),
        User(id=uuid4(), email="e@example.com", full_name="Nivik"),
        User(id=uuid4(), email="f@example.com", full_name="Rashmi"),
        User(id=uuid4(), email="g@example.com", full_name="Shashikala"),
    ]
    session.add_all(extra_users)
    session.commit()
    extra_ids = [str(u.id) for u in extra_users]
    session.close()

    group_resp = client.post(
        "/api/v1/groups",
        json={"name": "Trip Group", "type": "Trip", "currency": "INR"},
    )
    assert group_resp.status_code == 201
    group_id = group_resp.json()["id"]

    for email in ["b@example.com", "c@example.com", "d@example.com", "e@example.com", "f@example.com", "g@example.com"]:
        invite_resp = client.post(
            f"/api/v1/groups/{group_id}/members/invite",
            json={"email": email},
        )
        assert invite_resp.status_code == 200

    # Family debtors: USER_B, USER_C, Nagalakshmi, Nivik, Rashmi, Shashikala (6 members, Shashikala last).
    family_debtor_ids = [str(USER_B), str(USER_C), *extra_ids]
    nagalakshmi_id = extra_ids[0]
    shashikala_id = extra_ids[3]

    fam_creditor = client.post(
        f"/api/v1/groups/{group_id}/families",
        json={"name": "Creditor Family", "member_user_ids": [str(USER_A)], "head_user_id": str(USER_A)},
    )
    assert fam_creditor.status_code == 201

    fam_debtor = client.post(
        f"/api/v1/groups/{group_id}/families",
        json={"name": "Anjan's Family", "member_user_ids": family_debtor_ids, "head_user_id": str(USER_B)},
    )
    assert fam_debtor.status_code == 201

    # USER_A pays 18 indivisible Equal expenses split equally among all 6 debtor family members (100.00 / 6 each).
    for idx in range(18):
        resp = client.post(
            f"/api/v1/groups/{group_id}/expenses",
            json={
                "title": f"Meal {idx + 1}",
                "amount": 100.00,
                "paid_by": str(USER_A),
                "split_type": "Equal",
                "category": "Food",
                "splits": [{"user_id": uid, "value": 1} for uid in family_debtor_ids],
            },
        )
        assert resp.status_code == 201

    fin = client.get(f"/api/v1/groups/{group_id}/financial")
    assert fin.status_code == 200, fin.text
    payload = fin.json()
    balances = {row["user_id"]: Decimal(str(row["total_owed"])) for row in payload["balances"]}

    # 18 * 100.00 / 6 = exact 300.00 per member -> 0.00 difference across all 6!
    for uid in family_debtor_ids:
        assert balances[uid] == Decimal("300.00")
    assert balances[nagalakshmi_id] == balances[shashikala_id]

    fam_debts = payload["family_simplified"]
    assert len(fam_debts) == 1
    contribs = {m["user_id"]: Decimal(str(m["contribution_amount"])) for m in fam_debts[0]["from_members"]}
    assert contribs[nagalakshmi_id] == Decimal("300.00")
    assert contribs[shashikala_id] == Decimal("300.00")


def test_api_update_expense_keeps_cumulative_equal_fairness(client, seed_users):
    group_resp = client.post(
        "/api/v1/groups",
        json={"name": "Edit Test Group", "type": "Friends", "currency": "INR"},
    )
    group_id = group_resp.json()["id"]
    for email in ["b@example.com", "c@example.com"]:
        client.post(f"/api/v1/groups/{group_id}/members/invite", json={"email": email})

    participants = [str(USER_A), str(USER_B), str(USER_C)]
    exp_ids: list[str] = []
    for idx in range(3):
        res = client.post(
            f"/api/v1/groups/{group_id}/expenses",
            json={
                "title": f"Exp {idx + 1}",
                "amount": 100.00,
                "paid_by": str(USER_A),
                "split_type": "Equal",
                "category": "Other",
                "splits": [{"user_id": uid, "value": 1} for uid in participants],
            },
        )
        assert res.status_code == 201
        exp_ids.append(res.json()["id"])

    # Update expense #2 to another indivisible amount -> 3 expenses remain <= 0.01 apart.
    upd = client.put(
        f"/api/v1/expenses/{exp_ids[1]}",
        json={
            "title": "Exp 2 Updated",
            "amount": 101.00,
            "paid_by": str(USER_A),
            "split_type": "Equal",
            "category": "Other",
            "splits": [{"user_id": uid, "value": 1} for uid in participants],
        },
    )
    assert upd.status_code == 200

    fin = client.get(f"/api/v1/groups/{group_id}/financial")
    assert fin.status_code == 200, fin.text
    owed = [Decimal(str(row["total_owed"])) for row in fin.json()["balances"]]
    assert sum(owed) == Decimal("301.00")
    assert max(owed) - min(owed) <= Decimal("0.01")


def test_migration_0014_heals_skewed_equal_splits_and_preserves_settled_groups():
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    SessionLocal = sessionmaker(
        bind=engine,
        autoflush=False,
        autocommit=False,
        expire_on_commit=False,
    )
    session = SessionLocal()

    owner = User(id=uuid4(), email="owner@example.com", full_name="Anjan")
    u_naga = User(id=uuid4(), email="naga@example.com", full_name="Nagalakshmi")
    u_shashi = User(id=uuid4(), email="shashi@example.com", full_name="Shashikala")
    u_other1 = User(id=uuid4(), email="o1@example.com", full_name="Anand")
    u_other2 = User(id=uuid4(), email="o2@example.com", full_name="Nivik")
    u_other3 = User(id=uuid4(), email="o3@example.com", full_name="Rashmi")
    members = [owner, u_other1, u_naga, u_other2, u_other3, u_shashi]
    session.add_all(members)
    session.flush()

    g1 = Group(id=uuid4(), owner_id=owner.id, name="Active Trip", type="Trip", currency="INR")
    session.add(g1)
    session.flush()
    for m in members:
        session.add(
            GroupMember(
                group_id=g1.id,
                user_id=m.id,
                email=m.email,
                role="owner" if m.id == owner.id else "member",
                status="active",
            )
        )

    now = datetime.now(timezone.utc)
    for idx in range(15):
        exp = Expense(
            id=uuid4(),
            group_id=g1.id,
            title=f"Legacy skewed {idx + 1}",
            amount=Decimal("100.00"),
            paid_by=owner.id,
            split_type="Equal",
            category="Food",
            created_at=now,
            expense_date=now,
            updated_at=now,
        )
        session.add(exp)
        session.flush()
        # Simulate old bug: first 5 get 16.66, Shashikala (last) gets 16.70 (+4 paisa every time).
        for m_idx, m in enumerate(members):
            amt = Decimal("16.70") if m_idx == 5 else Decimal("16.66")
            session.add(ExpenseSplit(expense_id=exp.id, user_id=m.id, amount=amt, created_at=now))

    g2 = Group(id=uuid4(), owner_id=owner.id, name="Settled Old Trip", type="Trip", currency="INR")
    session.add(g2)
    session.flush()
    for m in [owner, u_naga, u_shashi]:
        session.add(
            GroupMember(
                group_id=g2.id,
                user_id=m.id,
                email=m.email,
                role="owner" if m.id == owner.id else "member",
                status="active",
            )
        )
    exp2 = Expense(
        id=uuid4(),
        group_id=g2.id,
        title="Settled Meal",
        amount=Decimal("100.00"),
        paid_by=owner.id,
        split_type="Equal",
        category="Food",
        created_at=now,
        expense_date=now,
        updated_at=now,
    )
    session.add(exp2)
    session.flush()
    session.add_all([
        ExpenseSplit(expense_id=exp2.id, user_id=owner.id, amount=Decimal("33.33"), created_at=now),
        ExpenseSplit(expense_id=exp2.id, user_id=u_naga.id, amount=Decimal("33.33"), created_at=now),
        ExpenseSplit(expense_id=exp2.id, user_id=u_shashi.id, amount=Decimal("33.34"), created_at=now),
        Settlement(group_id=g2.id, from_user_id=u_naga.id, to_user_id=owner.id, amount=Decimal("33.33"), created_by=owner.id),
        Settlement(group_id=g2.id, from_user_id=u_shashi.id, to_user_id=owner.id, amount=Decimal("33.34"), created_by=owner.id),
    ])

    g1_id, g2_id = g1.id, g2.id
    naga_id, shashi_id = str(u_naga.id), str(u_shashi.id)
    member_ids = [str(m.id) for m in members]
    session.commit()
    session.close()

    with engine.begin() as conn:
        _MIGRATION_0014._rebalance_group_equal_splits(conn)

    verify = SessionLocal()
    g1_splits = verify.execute(
        select(ExpenseSplit.user_id, ExpenseSplit.amount)
        .join(Expense, Expense.id == ExpenseSplit.expense_id)
        .where(Expense.group_id == g1_id)
    ).all()

    by_user: dict[str, Decimal] = {}
    for uid, amt in g1_splits:
        by_user[str(uid)] = by_user.get(str(uid), Decimal("0.00")) + Decimal(str(amt))

    # 15 * 100.00 / 6 = exact 250.00 per member -> 0.00 difference between Nagalakshmi and Shashikala!
    assert by_user[naga_id] == Decimal("250.00")
    assert by_user[shashi_id] == Decimal("250.00")
    for uid in member_ids:
        assert by_user[uid] == Decimal("250.00")

    g2_splits = {
        str(uid): Decimal(str(amt))
        for uid, amt in verify.execute(
            select(ExpenseSplit.user_id, ExpenseSplit.amount)
            .join(Expense, Expense.id == ExpenseSplit.expense_id)
            .where(Expense.group_id == g2_id)
        ).all()
    }
    assert g2_splits[naga_id] == Decimal("33.33")
    assert g2_splits[shashi_id] == Decimal("33.34")
    verify.close()
