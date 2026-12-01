from decimal import Decimal
from uuid import UUID

from app.core.security import CurrentUser, get_current_user
from app.main import app
from app.models import GroupMember, User
from .conftest import TestingSessionLocal, USER_A, USER_B, USER_C


def _create_group(client, name="Family Trip"):
    res = client.post(
        "/api/v1/groups",
        json={"name": name, "type": "Trip", "currency": "INR"},
    )
    assert res.status_code == 201
    return res.json()["id"]


def _batch_add(client, gid, names):
    res = client.post(f"/api/v1/groups/{gid}/members/batch", json={"names": names})
    assert res.status_code == 201
    return res.json()


def _create_expense(client, gid, title, amount, paid_by, split_type, splits):
    res = client.post(
        f"/api/v1/groups/{gid}/expenses",
        json={
            "title": title,
            "amount": amount,
            "paid_by": str(paid_by),
            "split_type": split_type,
            "category": "Food",
            "splits": [{"user_id": str(uid), "value": val} for uid, val in splits],
        },
    )
    assert res.status_code == 201, res.text
    return res.json()


def test_optional_families_preserve_standard_financials(client, seed_users):
    gid = _create_group(client)
    added = _batch_add(client, gid, ["Member B"])
    uid_b = UUID(added[0]["user_id"])

    _create_expense(
        client, gid, "Tea", "100.00", USER_A, "Equal", [(USER_A, "50.00"), (uid_b, "50.00")]
    )

    fin = client.get(f"/api/v1/groups/{gid}/financial").json()
    assert fin["families"] == []
    assert fin["family_balances"] == []
    assert fin["family_direct"] == []
    assert fin["family_simplified"] == []
    assert len(fin["simplified"]) == 1
    assert Decimal(str(fin["simplified"][0]["amount"])) == Decimal("50.00")


def test_five_families_twenty_members_and_exact_180_settlement(client, seed_users):
    gid = _create_group(client, "Goa 5 Families")

    # Seed 19 more members (20 total including USER_A)
    names = [f"Person {i}" for i in range(2, 21)]
    created = _batch_add(client, gid, names)
    all_uids = [USER_A] + [UUID(m["user_id"]) for m in created]
    assert len(all_uids) == 20

    # Group into 5 families of 4 members each
    families = []
    for idx in range(5):
        chunk = all_uids[idx * 4 : (idx + 1) * 4]
        res = client.post(
            f"/api/v1/groups/{gid}/families",
            json={
                "name": f"Family {idx + 1}",
                "member_user_ids": [str(u) for u in chunk],
                "head_user_id": str(chunk[0]),
            },
        )
        assert res.status_code == 201, res.text
        families.append(res.json())

    # Split ₹2,000 dinner equally across all 20 members -> ₹100 each (USER_A in Family 1 paid ₹2,000)
    equal_splits = [(u, "100.00") for u in all_uids]
    _create_expense(client, gid, "Big Family Dinner", "2000.00", USER_A, "Equal", equal_splits)

    fin = client.get(f"/api/v1/groups/{gid}/financial").json()
    assert len(fin["families"]) == 5
    assert len(fin["family_balances"]) == 5

    # Family 1 paid 2000 and owes 400 (4 x 100) -> net +1600
    # Families 2..5 each owe 400 (4 x 100) -> net -400
    f1_bal = next(b for b in fin["family_balances"] if b["family_id"] == families[0]["id"])
    assert Decimal(str(f1_bal["net_balance"])) == Decimal("1600.00")
    for fam in families[1:]:
        fb = next(b for b in fin["family_balances"] if b["family_id"] == fam["id"])
        assert Decimal(str(fb["net_balance"])) == Decimal("-400.00")

    # Simplified debts across families must show ONLY 4 family-to-family transfers of 400 each (instead of 16!)
    assert len(fin["family_simplified"]) == 4
    for edge in fin["family_simplified"]:
        assert Decimal(str(edge["amount"])) == Decimal("400.00")
        assert edge["to_family_id"] == families[0]["id"]
        assert len(edge["from_members"]) == 4
        assert all(Decimal(str(m["contribution_amount"])) == Decimal("100.00") for m in edge["from_members"])

    # Now add a specific exact split on Family 2 members: a=50, b=40, c=50, d=40 -> 180 extra owed to Family 1 head
    fam2_uids = all_uids[4:8]
    _create_expense(
        client,
        gid,
        "Boat Tickets Family 2",
        "180.00",
        USER_A,
        "Exact",
        [(fam2_uids[0], "50.00"), (fam2_uids[1], "40.00"), (fam2_uids[2], "50.00"), (fam2_uids[3], "40.00")],
    )

    # First pay off the 400 base so Family 2 owes exact [150, 140, 150, 140] -> let's test direct settlement math on Family 2 total 580:
    fin2 = client.get(f"/api/v1/groups/{gid}/financial").json()
    f2_edge = next(e for e in fin2["family_simplified"] if e["from_family_id"] == families[1]["id"])
    assert Decimal(str(f2_edge["amount"])) == Decimal("580.00")
    contribs = [Decimal(str(m["contribution_amount"])) for m in f2_edge["from_members"]]
    assert sum(contribs) == Decimal("580.00")

    # Settle Family 2 -> Family 1 in 1 transaction with Family 2 Head paying
    settle_res = client.post(
        f"/api/v1/groups/{gid}/settlements/family",
        json={
            "from_family_id": families[1]["id"],
            "to_family_id": families[0]["id"],
            "payer_user_id": str(fam2_uids[0]),
            "amount": "580.00",
            "note": "Family 2 UPI transfer",
        },
    )
    assert settle_res.status_code == 201, settle_res.text
    rows = settle_res.json()
    assert len(rows) == 4
    batch_ids = {r["settlement_batch_id"] for r in rows}
    assert len(batch_ids) == 1
    assert sum(Decimal(str(r["amount"])) for r in rows) == Decimal("580.00")
    assert all(r["family_from_name"] == "Family 2" for r in rows)
    assert all(r["family_to_name"] == "Family 1" for r in rows)

    # Verify ALL 4 members of Family 2 now have exact 0.00 balance in Individual view!
    fin_after = client.get(f"/api/v1/groups/{gid}/financial").json()
    for uid in fam2_uids:
        bal = next(b for b in fin_after["balances"] if UUID(b["user_id"]) == uid)
        assert Decimal(str(bal["net_balance"])) == Decimal("0.00")

    f2_after = next(b for b in fin_after["family_balances"] if b["family_id"] == families[1]["id"])
    assert Decimal(str(f2_after["net_balance"])) == Decimal("0.00")


def test_exact_180_breakdown_mixed_credits_partial_and_batch_delete(client, seed_users):
    gid = _create_group(client, "Exact 180 Test")
    added = _batch_add(client, gid, ["A", "B", "C", "D", "Creditor E"])
    uid_a, uid_b, uid_c, uid_d, uid_e = [UUID(m["user_id"]) for m in added]

    fam = client.post(
        f"/api/v1/groups/{gid}/families",
        json={
            "name": "Sharma Family",
            "member_user_ids": [str(uid_a), str(uid_b), str(uid_c), str(uid_d)],
            "head_user_id": str(uid_a),
        },
    ).json()

    # Exact breakdown: A=50, B=40, C=50, D=40 -> 180 owed to Creditor E
    _create_expense(
        client,
        gid,
        "Group Cab",
        "180.00",
        uid_e,
        "Exact",
        [(uid_a, "50.00"), (uid_b, "40.00"), (uid_c, "50.00"), (uid_d, "40.00")],
    )

    debts = client.get(f"/api/v1/groups/{gid}/debts").json()
    assert len(debts["family_simplified"]) == 1
    edge = debts["family_simplified"][0]
    assert Decimal(str(edge["amount"])) == Decimal("180.00")
    assert edge["from_name"] == "Sharma Family"
    assert edge["to_name"] == "Creditor E"
    by_uid = {UUID(m["user_id"]): Decimal(str(m["contribution_amount"])) for m in edge["from_members"]}
    assert by_uid == {
        uid_a: Decimal("50.00"),
        uid_b: Decimal("40.00"),
        uid_c: Decimal("50.00"),
        uid_d: Decimal("40.00"),
    }

    # Partial payment of ₹90 out of ₹180 (must proportionally settle 25, 20, 25, 20)
    res_part = client.post(
        f"/api/v1/groups/{gid}/settlements/family",
        json={
            "from_family_id": fam["id"],
            "to_user_id": str(uid_e),
            "payer_user_id": str(uid_b),  # Non-head family member paying!
            "amount": "90.00",
            "note": "Part 1 UPI",
        },
    )
    assert res_part.status_code == 201, res_part.text
    rows_part = res_part.json()
    assert len(rows_part) == 4
    batch_1 = rows_part[0]["settlement_batch_id"]
    paid_by_uids = {UUID(r["from_user_id"]): Decimal(str(r["amount"])) for r in rows_part}
    assert paid_by_uids == {
        uid_a: Decimal("25.00"),
        uid_b: Decimal("20.00"),
        uid_c: Decimal("25.00"),
        uid_d: Decimal("20.00"),
    }
    assert all(UUID(r["paid_by_user_id"]) == uid_b for r in rows_part)

    # Attempt overpayment (> remaining 90) -> 409 Conflict
    res_over = client.post(
        f"/api/v1/groups/{gid}/settlements/family",
        json={
            "from_family_id": fam["id"],
            "to_user_id": str(uid_e),
            "payer_user_id": str(uid_a),
            "amount": "95.00",
        },
    )
    assert res_over.status_code == 409

    # Delete batch 1 -> reverts all 4 legs back cleanly to 180 owed!
    del_res = client.delete(f"/api/v1/groups/{gid}/settlements/batches/{batch_1}")
    assert del_res.status_code == 204
    debts_reverted = client.get(f"/api/v1/groups/{gid}/debts").json()
    assert Decimal(str(debts_reverted["family_simplified"][0]["amount"])) == Decimal("180.00")

    # Now test mixed credit inside family (Mom/USER_A in family paid ₹30 for Creditor E):
    # First add Mom (USER_A) into Sharma Family with Net +30
    client.put(
        f"/api/v1/groups/{gid}/families/{fam['id']}",
        json={
            "name": "Sharma Family",
            "member_user_ids": [str(USER_A), str(uid_a), str(uid_b), str(uid_c), str(uid_d)],
            "head_user_id": str(USER_A),
        },
    )
    # Mom paid ₹30 for E -> E owes Mom 30 (E=+150, Mom=+30, A=-50, B=-40, C=-50, D=-40) -> Family net = -150!
    _create_expense(client, gid, "Chai", "30.00", USER_A, "Exact", [(uid_e, "30.00")])

    fin_mixed = client.get(f"/api/v1/groups/{gid}/financial").json()
    sharma_fb = next(b for b in fin_mixed["family_balances"] if b["family_id"] == fam["id"])
    assert Decimal(str(sharma_fb["net_balance"])) == Decimal("-150.00")
    assert len(fin_mixed["family_simplified"]) == 1
    assert Decimal(str(fin_mixed["family_simplified"][0]["amount"])) == Decimal("150.00")

    # Even though Mom (USER_A) personally has net +30, Mom can act as payer for the family's ₹150 settlement!
    settle_mixed = client.post(
        f"/api/v1/groups/{gid}/settlements/family",
        json={
            "from_family_id": fam["id"],
            "to_user_id": str(uid_e),
            "payer_user_id": str(USER_A),
            "amount": "150.00",
        },
    )
    assert settle_mixed.status_code == 201, settle_mixed.text
    fin_done = client.get(f"/api/v1/groups/{gid}/financial").json()
    assert fin_done["family_simplified"] == []
    e_bal = next(b for b in fin_done["balances"] if UUID(b["user_id"]) == uid_e)
    assert Decimal(str(e_bal["net_balance"])) == Decimal("0.00")


def test_family_conflicts_permissions_placeholder_claim_and_cleanup(client, seed_users):
    gid = _create_group(client, "Permissions & Claims")
    created = _batch_add(client, gid, ["Dad", "Kid"])
    uid_dad, uid_kid = UUID(created[0]["user_id"]), UUID(created[1]["user_id"])
    dad_placeholder_member_id = created[0]["id"]

    # Add USER_B as a viewer & USER_C as active member
    with TestingSessionLocal() as session:
        session.add(GroupMember(group_id=UUID(gid), user_id=USER_B, email="b@example.com", role="viewer", status="active"))
        session.commit()

    # Head not in members -> 400
    bad_head = client.post(
        f"/api/v1/groups/{gid}/families",
        json={"name": "Bad Head", "member_user_ids": [str(uid_kid)], "head_user_id": str(uid_dad)},
    )
    assert bad_head.status_code == 400

    # Missing head_user_id -> 422 validation error (Family Head is compulsory)
    missing_head = client.post(
        f"/api/v1/groups/{gid}/families",
        json={"name": "No Head Family", "member_user_ids": [str(uid_kid)]},
    )
    assert missing_head.status_code == 422

    # Optional member group name omitted -> auto-named using Lead ("Dad's Group")
    auto_named_res = client.post(
        f"/api/v1/groups/{gid}/families",
        json={"member_user_ids": [str(uid_dad), str(uid_kid)], "head_user_id": str(uid_dad)},
    )
    assert auto_named_res.status_code == 201, auto_named_res.text
    auto_fam = auto_named_res.json()
    assert auto_fam["name"] == "Dad's Group"
    assert UUID(auto_fam["head_user_id"]) == uid_dad

    # Updating name to blank re-derives using new Lead ("Kid's Group"), then rename to "Verma Group"
    rename_blank = client.put(
        f"/api/v1/groups/{gid}/families/{auto_fam['id']}",
        json={"name": "   ", "member_user_ids": [str(uid_dad), str(uid_kid)], "head_user_id": str(uid_kid)},
    )
    assert rename_blank.status_code == 200, rename_blank.text
    assert rename_blank.json()["name"] == "Kid's Group"

    f1 = client.put(
        f"/api/v1/groups/{gid}/families/{auto_fam['id']}",
        json={"name": "Verma Family", "member_user_ids": [str(uid_dad), str(uid_kid)], "head_user_id": str(uid_dad)},
    )
    assert f1.status_code == 200
    f1_id = f1.json()["id"]

    # Conflict: cannot add Kid into Family 2 without removing from Verma Family
    conflict = client.post(
        f"/api/v1/groups/{gid}/families",
        json={"name": "Family 2", "member_user_ids": [str(uid_kid)], "head_user_id": str(uid_kid)},
    )
    assert conflict.status_code == 409

    # Switch to USER_B (viewer) -> blocked from creating or deleting families (403)
    app.dependency_overrides[get_current_user] = lambda: CurrentUser(id=USER_B, email="b@example.com", full_name="B")
    assert (
        client.post(
            f"/api/v1/groups/{gid}/families",
            json={"name": "V Fam", "member_user_ids": [str(USER_B)], "head_user_id": str(USER_B)},
        ).status_code
        == 403
    )
    assert client.delete(f"/api/v1/groups/{gid}/families/{f1_id}").status_code == 403

    # Switch to USER_C who accepts invitation & claims "Dad" placeholder
    app.dependency_overrides[get_current_user] = lambda: CurrentUser(id=USER_C, email="c@example.com", full_name="Real Dad")
    claim_res = client.post(
        f"/api/v1/groups/{gid}/members/accept",
        json={"group_id": gid, "full_name": "Real Dad", "claim_member_id": dad_placeholder_member_id},
    )
    assert claim_res.status_code == 200, claim_res.text

    # Verify Verma Family transferred head_user_id & membership cleanly to USER_C!
    fams_after = client.get(f"/api/v1/groups/{gid}/families").json()
    assert len(fams_after) == 1
    assert UUID(fams_after[0]["head_user_id"]) == USER_C
    assert {UUID(m["user_id"]) for m in fams_after[0]["members"]} == {USER_C, uid_kid}

    # Verify removing current Head (USER_C) cleanly promotes remaining member (uid_kid) to Head!
    app.dependency_overrides[get_current_user] = lambda: CurrentUser(id=USER_A, email="a@example.com", full_name="A")
    members_now = client.get(f"/api/v1/groups/{gid}/members").json()
    dad_member_row = next(m for m in members_now if m["user_id"] and UUID(m["user_id"]) == USER_C)
    assert client.delete(f"/api/v1/groups/{gid}/members/{dad_member_row['id']}").status_code == 204
    fams_after_remove = client.get(f"/api/v1/groups/{gid}/families").json()
    assert [UUID(m["user_id"]) for m in fams_after_remove[0]["members"]] == [uid_kid]
    assert UUID(fams_after_remove[0]["head_user_id"]) == uid_kid

    # Disband family -> 204
    assert client.delete(f"/api/v1/groups/{gid}/families/{f1_id}").status_code == 204
    assert client.get(f"/api/v1/groups/{gid}/families").json() == []


def test_other_members_emails_redacted_outside_profile(client, seed_users):
    gid = _create_group(client, "Privacy Group")

    # Add USER_B whose full_name is None (so any email fallback would leak secret@example.com!)
    with TestingSessionLocal() as session:
        user_b = session.get(User, USER_B)
        user_b.full_name = None
        user_b.email = "secret_b@example.com"
        session.add(
            GroupMember(
                group_id=UUID(gid),
                user_id=USER_B,
                email="secret_b@example.com",
                role="member",
                status="active",
            )
        )
        # Also add an email-tagged unclaimed placeholder
        session.add(
            GroupMember(
                group_id=UUID(gid),
                user_id=None,
                email="invited_guest@example.com",
                role="member",
                status="active",
                is_placeholder=True,
                display_name="Guest",
            )
        )
        session.commit()

    # Create a family containing USER_A and USER_B, plus an expense so debts & balances serialize both
    client.post(
        f"/api/v1/groups/{gid}/families",
        json={"name": "Host Fam", "member_user_ids": [str(USER_A), str(USER_B)], "head_user_id": str(USER_A)},
    )
    _create_expense(
        client,
        gid,
        "Snacks",
        "100.00",
        USER_A,
        "Equal",
        [(USER_A, "50.00"), (USER_B, "50.00")],
    )

    # Profile endpoint MUST still include caller's own email
    me = client.get("/api/v1/users/me")
    if me.status_code == 404:
        me = client.get("/api/v1/me")
    assert me.status_code == 200
    assert me.json()["email"] == "a@example.com"

    # Members endpoint MUST redact other users' emails
    members = client.get(f"/api/v1/groups/{gid}/members").json()
    m_a = next(m for m in members if m["user_id"] == str(USER_A))
    m_b = next(m for m in members if m["user_id"] == str(USER_B))
    assert m_a["email"] == "a@example.com"
    assert m_b["email"] is None

    # Financial / balances / families endpoints MUST redact USER_B email AND never use email as name fallback
    fin = client.get(f"/api/v1/groups/{gid}/financial").json()
    b_bal = next(b for b in fin["balances"] if b["user_id"] == str(USER_B))
    assert b_bal["email"] is None
    assert fin["simplified"][0]["from_name"] == "Member"
    assert "secret_b@example.com" not in str(fin)

    # Unclaimed endpoint MUST NOT expose invited_guest@example.com to USER_A,
    # while returning it only when the matching invited user fetches it.
    unclaimed_as_a = client.get(f"/api/v1/groups/{gid}/members/unclaimed").json()
    assert unclaimed_as_a[0]["email"] is None

    app.dependency_overrides[get_current_user] = lambda: CurrentUser(
        id=USER_C, email="invited_guest@example.com", full_name="Guest"
    )
    unclaimed_as_invited = client.get(f"/api/v1/groups/{gid}/members/unclaimed").json()
    assert unclaimed_as_invited[0]["email"] == "invited_guest@example.com"
