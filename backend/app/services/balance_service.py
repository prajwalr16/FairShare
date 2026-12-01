from __future__ import annotations

from collections import defaultdict
from decimal import Decimal
from uuid import UUID

from sqlalchemy import Numeric, cast, func, literal, select, union_all
from sqlalchemy.orm import Session

from ..models import Expense, ExpenseSplit, GroupMember, Settlement, User
from .family_service import list_group_families
from .permissions import get_group_and_role

CENT = Decimal("0.01")
EPSILON = Decimal("0.005")


def money(value: Decimal | int | float | None) -> Decimal:
    return Decimal(value or 0).quantize(CENT)


def _zero_numeric():
    return cast(literal(0), Numeric(14, 2))


def _load_financial_totals(session: Session, group_id: UUID, exclude_settlement_id: UUID | None = None):
    zero = _zero_numeric()
    paid = (
        select(Expense.paid_by.label("user_id"), func.sum(Expense.amount).label("paid"), zero.label("owed"), zero.label("sent"), zero.label("received"))
        .where(Expense.group_id == group_id)
        .group_by(Expense.paid_by)
    )
    owed = (
        select(ExpenseSplit.user_id.label("user_id"), zero.label("paid"), func.sum(ExpenseSplit.amount).label("owed"), zero.label("sent"), zero.label("received"))
        .join(Expense, Expense.id == ExpenseSplit.expense_id)
        .where(Expense.group_id == group_id)
        .group_by(ExpenseSplit.user_id)
    )
    settlement_filter = Settlement.group_id == group_id
    if exclude_settlement_id:
        settlement_filter = settlement_filter & (Settlement.id != exclude_settlement_id)
    sent = (
        select(Settlement.from_user_id.label("user_id"), zero.label("paid"), zero.label("owed"), func.sum(Settlement.amount).label("sent"), zero.label("received"))
        .where(settlement_filter)
        .group_by(Settlement.from_user_id)
    )
    received = (
        select(Settlement.to_user_id.label("user_id"), zero.label("paid"), zero.label("owed"), zero.label("sent"), func.sum(Settlement.amount).label("received"))
        .where(settlement_filter)
        .group_by(Settlement.to_user_id)
    )
    combined = union_all(paid, owed, sent, received).subquery()
    statement = (
        select(
            combined.c.user_id,
            User.full_name,
            User.email,
            func.sum(combined.c.paid).label("paid"),
            func.sum(combined.c.owed).label("owed"),
            func.sum(combined.c.sent).label("sent"),
            func.sum(combined.c.received).label("received"),
        )
        .outerjoin(User, User.id == combined.c.user_id)
        .group_by(combined.c.user_id, User.full_name, User.email)
    )
    rows = session.execute(statement).all()
    return [
        (row.user_id, row.full_name, row.email, money(row.paid), money(row.owed), money(row.sent), money(row.received))
        for row in rows
    ]


def _load_pair_deltas(session: Session, group_id: UUID, exclude_settlement_id: UUID | None = None):
    expense_pairs = (
        select(
            ExpenseSplit.user_id.label("from_user_id"),
            Expense.paid_by.label("to_user_id"),
            func.sum(ExpenseSplit.amount).label("delta"),
        )
        .join(Expense, Expense.id == ExpenseSplit.expense_id)
        .where(Expense.group_id == group_id, ExpenseSplit.user_id != Expense.paid_by)
        .group_by(ExpenseSplit.user_id, Expense.paid_by)
    )
    settlement_filter = Settlement.group_id == group_id
    if exclude_settlement_id:
        settlement_filter = settlement_filter & (Settlement.id != exclude_settlement_id)
    settlement_pairs = (
        select(
            Settlement.from_user_id.label("from_user_id"),
            Settlement.to_user_id.label("to_user_id"),
            (-func.sum(Settlement.amount)).label("delta"),
        )
        .where(settlement_filter)
        .group_by(Settlement.from_user_id, Settlement.to_user_id)
    )
    combined = union_all(expense_pairs, settlement_pairs).subquery()
    rows = session.execute(
        select(combined.c.from_user_id, combined.c.to_user_id, func.sum(combined.c.delta).label("delta"))
        .group_by(combined.c.from_user_id, combined.c.to_user_id)
    ).all()
    return {(row.from_user_id, row.to_user_id): money(row.delta) for row in rows if row.from_user_id and row.to_user_id}


def _load_members(session: Session, group_id: UUID):
    rows = session.execute(
        select(GroupMember, User)
        .outerjoin(User, User.id == GroupMember.user_id)
        .where(GroupMember.group_id == group_id, GroupMember.status == "active")
    ).all()
    return rows


def _user_name(info: tuple[str | None, str | None] | None) -> str:
    if not info:
        return "Member"
    return info[0] or "Member"


def simplify_balances(balances: list[dict]) -> list[dict]:
    creditors = [
        {"user_id": balance["user_id"], "amount": money(max(balance["net_balance"], 0))}
        for balance in balances if balance["net_balance"] > EPSILON
    ]
    debtors = [
        {"user_id": balance["user_id"], "amount": money(max(-balance["net_balance"], 0))}
        for balance in balances if balance["net_balance"] < -EPSILON
    ]
    names = {balance["user_id"]: balance["full_name"] or "Member" for balance in balances}
    creditors.sort(key=lambda item: item["amount"], reverse=True)
    debtors.sort(key=lambda item: item["amount"], reverse=True)
    result: list[dict] = []
    i = j = 0
    while i < len(debtors) and j < len(creditors):
        amount = money(min(debtors[i]["amount"], creditors[j]["amount"]))
        if amount > EPSILON:
            result.append({
                "from_user_id": debtors[i]["user_id"],
                "to_user_id": creditors[j]["user_id"],
                "from_name": names[debtors[i]["user_id"]],
                "to_name": names[creditors[j]["user_id"]],
                "amount": amount,
            })
        debtors[i]["amount"] = money(debtors[i]["amount"] - amount)
        creditors[j]["amount"] = money(creditors[j]["amount"] - amount)
        if debtors[i]["amount"] <= EPSILON: i += 1
        if creditors[j]["amount"] <= EPSILON: j += 1
    return result


def allocate_weighted(target: Decimal, weights: list[tuple[UUID, Decimal]]) -> dict[UUID, Decimal]:
    """Distribute target amount across positive weights using largest-remainder cent rounding.

    Guarantees sum(allocated.values()) == money(target) when target <= sum(weights),
    and no individual allocation exceeds its weight.
    """
    target_m = money(target)
    positive = [(uid, money(w)) for uid, w in weights if money(w) > Decimal("0.00")]
    if target_m <= Decimal("0.00") or not positive:
        return {}

    total_w = sum((w for _, w in positive), Decimal("0.00"))
    if total_w <= Decimal("0.00"):
        return {}

    target_cents = int((target_m * 100).to_integral_value())
    weight_cents = [(uid, int((w * 100).to_integral_value())) for uid, w in positive]
    total_w_cents = sum(max_c for _, max_c in weight_cents)
    if total_w_cents <= 0:
        return {}

    effective_target = min(target_cents, total_w_cents)

    floors: list[tuple[UUID, int, int, int]] = []
    for uid, max_c in weight_cents:
        prod = effective_target * max_c
        floor_c = min(max_c, prod // total_w_cents)
        rem = prod % total_w_cents
        floors.append((uid, floor_c, rem, max_c))

    allocated: dict[UUID, int] = {uid: floor_c for uid, floor_c, _, _ in floors}
    remaining = effective_target - sum(allocated.values())

    candidates = sorted(floors, key=lambda item: item[2], reverse=True)
    for uid, _, _, max_c in candidates:
        if remaining <= 0:
            break
        if allocated[uid] < max_c:
            allocated[uid] += 1
            remaining -= 1

    if remaining > 0:
        for uid, _, _, max_c in candidates:
            if remaining <= 0:
                break
            give = min(remaining, max_c - allocated[uid])
            if give > 0:
                allocated[uid] += give
                remaining -= give

    return {
        uid: (Decimal(cents) / Decimal(100)).quantize(CENT)
        for uid, cents in allocated.items()
        if cents > 0
    }


def _balances_from_totals(financial_totals, member_rows=None, current_user_id: UUID | None = None) -> list[dict]:
    member_meta = {}
    if member_rows:
        for member, user in member_rows:
            if member.user_id:
                member_meta[member.user_id] = (
                    member.display_name or (user.full_name if user else None),
                    user.email if user else member.email,
                    member.role,
                )

    totals_by_user = {}
    for user_id, full_name, email, paid, owed, sent, received in financial_totals:
        totals_by_user[user_id] = (full_name, email, paid, owed, sent, received)

    user_ids = set(member_meta) | set(totals_by_user)
    if current_user_id:
        user_ids.add(current_user_id)
    balances = []
    for user_id in user_ids:
        full_name, email, paid, owed, sent, received = totals_by_user.get(
            user_id,
            (member_meta.get(user_id, (None, None, None))[0], member_meta.get(user_id, (None, None, None))[1], Decimal("0"), Decimal("0"), Decimal("0"), Decimal("0")),
        )
        if user_id in member_meta:
            full_name = member_meta[user_id][0] or full_name
            email = email or member_meta[user_id][1]
        role = member_meta.get(user_id, (None, None, "former_member"))[2]
        balances.append({
            "user_id": user_id,
            "full_name": full_name,
            "email": email if (current_user_id and user_id == current_user_id) else None,
            "role": role,
            "total_paid": money(paid),
            "total_owed": money(owed),
            "net_balance": money(paid - owed + sent - received),
        })
    balances.sort(key=lambda item: (0 if current_user_id and item["user_id"] == current_user_id else 1, (item["full_name"] or "").lower()))
    return balances


def compute_family_financials(
    balances: list[dict],
    pair_deltas: dict[tuple[UUID, UUID], Decimal],
    families: list[dict],
    current_user_id: UUID | None = None,
) -> tuple[list[dict], list[dict], list[dict]]:
    """Aggregate member balances and debts by optional family subgroups."""
    if not families:
        return [], [], []

    bal_by_user = {b["user_id"]: b for b in balances}
    user_to_entity: dict[UUID, str] = {}
    entities: dict[str, dict] = {}

    for fam in families:
        ent_id = f"family:{fam['id']}"
        member_breakdowns: list[dict] = []
        total_paid = Decimal("0.00")
        total_owed = Decimal("0.00")
        net_balance = Decimal("0.00")
        member_ids: set[UUID] = set()

        for fm in fam.get("members", []):
            uid = fm["user_id"]
            member_ids.add(uid)
            user_to_entity[uid] = ent_id
            b = bal_by_user.get(uid)
            paid_v = money(b["total_paid"]) if b else Decimal("0.00")
            owed_v = money(b["total_owed"]) if b else Decimal("0.00")
            net_v = money(b["net_balance"]) if b else Decimal("0.00")
            display = fm.get("full_name") or (b["full_name"] if b else None) or "Member"
            total_paid = money(total_paid + paid_v)
            total_owed = money(total_owed + owed_v)
            net_balance = money(net_balance + net_v)
            member_breakdowns.append({
                "user_id": uid,
                "name": display,
                "total_paid": paid_v,
                "total_owed": owed_v,
                "net_balance": net_v,
                "contribution_amount": None,
            })

        if not member_ids:
            continue

        head_id = fam.get("head_user_id") if fam.get("head_user_id") in member_ids else None
        entities[ent_id] = {
            "entity_id": ent_id,
            "is_family": True,
            "family_id": fam["id"],
            "head_user_id": head_id,
            "name": fam["name"],
            "total_paid": total_paid,
            "total_owed": total_owed,
            "net_balance": net_balance,
            "members": member_breakdowns,
            "member_ids": member_ids,
        }

    # Include ungrouped members as standalone entities
    for b in balances:
        uid = b["user_id"]
        if uid in user_to_entity:
            continue
        ent_id = f"user:{uid}"
        user_to_entity[uid] = ent_id
        name = b["full_name"] or "Member"
        entities[ent_id] = {
            "entity_id": ent_id,
            "is_family": False,
            "family_id": None,
            "head_user_id": uid,
            "name": name,
            "total_paid": money(b["total_paid"]),
            "total_owed": money(b["total_owed"]),
            "net_balance": money(b["net_balance"]),
            "members": [{
                "user_id": uid,
                "name": name,
                "total_paid": money(b["total_paid"]),
                "total_owed": money(b["total_owed"]),
                "net_balance": money(b["net_balance"]),
                "contribution_amount": None,
            }],
            "member_ids": {uid},
        }

    def _pick_representative(ent: dict, role_hint: str) -> UUID:
        if ent.get("head_user_id") and ent["head_user_id"] in ent["member_ids"]:
            return ent["head_user_id"]
        if role_hint == "debtor":
            best = min(ent["members"], key=lambda m: m["net_balance"])
        else:
            best = max(ent["members"], key=lambda m: m["net_balance"])
        return best["user_id"]

    def _attach_contributions(members_list: list[dict], allocs: dict[UUID, Decimal]) -> list[dict]:
        return [
            {
                **m,
                "contribution_amount": allocs.get(m["user_id"], Decimal("0.00")),
            }
            for m in members_list
        ]

    # 1. Family balances output
    family_balances = sorted(
        [
            {
                "entity_id": ent["entity_id"],
                "is_family": ent["is_family"],
                "family_id": ent["family_id"],
                "head_user_id": ent["head_user_id"],
                "name": ent["name"],
                "total_paid": ent["total_paid"],
                "total_owed": ent["total_owed"],
                "net_balance": ent["net_balance"],
                "members": ent["members"],
            }
            for ent in entities.values()
        ],
        key=lambda item: (
            0 if current_user_id and any(m["user_id"] == current_user_id for m in item["members"]) else 1,
            0 if item["is_family"] else 1,
            item["name"].lower(),
        ),
    )

    # 2. Family simplified debts (greedy on consolidated entity net balances)
    creditors = [
        {"entity_id": eid, "amount": money(max(ent["net_balance"], Decimal("0")))}
        for eid, ent in entities.items()
        if ent["net_balance"] > EPSILON
    ]
    debtors = [
        {"entity_id": eid, "amount": money(max(-ent["net_balance"], Decimal("0")))}
        for eid, ent in entities.items()
        if ent["net_balance"] < -EPSILON
    ]
    creditors.sort(key=lambda x: x["amount"], reverse=True)
    debtors.sort(key=lambda x: x["amount"], reverse=True)

    family_simplified: list[dict] = []
    i = j = 0
    while i < len(debtors) and j < len(creditors):
        edge_amt = money(min(debtors[i]["amount"], creditors[j]["amount"]))
        if edge_amt > EPSILON:
            from_ent = entities[debtors[i]["entity_id"]]
            to_ent = entities[creditors[j]["entity_id"]]

            from_weights = [
                (m["user_id"], money(-m["net_balance"]))
                for m in from_ent["members"]
                if m["net_balance"] < -EPSILON
            ]
            if not from_weights:
                from_weights = [(m["user_id"], Decimal("1.00")) for m in from_ent["members"]]
            from_allocs = allocate_weighted(edge_amt, from_weights)

            to_weights = [
                (m["user_id"], money(m["net_balance"]))
                for m in to_ent["members"]
                if m["net_balance"] > EPSILON
            ]
            if not to_weights:
                to_weights = [(m["user_id"], Decimal("1.00")) for m in to_ent["members"]]
            to_allocs = allocate_weighted(edge_amt, to_weights)

            family_simplified.append({
                "from_entity_id": from_ent["entity_id"],
                "to_entity_id": to_ent["entity_id"],
                "from_is_family": from_ent["is_family"],
                "to_is_family": to_ent["is_family"],
                "from_family_id": from_ent["family_id"],
                "to_family_id": to_ent["family_id"],
                "from_user_id": _pick_representative(from_ent, "debtor"),
                "to_user_id": _pick_representative(to_ent, "creditor"),
                "from_name": from_ent["name"],
                "to_name": to_ent["name"],
                "amount": edge_amt,
                "from_members": _attach_contributions(from_ent["members"], from_allocs),
                "to_members": _attach_contributions(to_ent["members"], to_allocs),
            })

        debtors[i]["amount"] = money(debtors[i]["amount"] - edge_amt)
        creditors[j]["amount"] = money(creditors[j]["amount"] - edge_amt)
        if debtors[i]["amount"] <= EPSILON:
            i += 1
        if creditors[j]["amount"] <= EPSILON:
            j += 1

    # 3. Family direct debts (pair deltas rolled up to entities; intra-family cancelled)
    entity_pair_deltas: dict[tuple[str, str], Decimal] = defaultdict(lambda: Decimal("0.00"))
    for (u, v), delta in pair_deltas.items():
        eu = user_to_entity.get(u)
        ev = user_to_entity.get(v)
        if not eu or not ev or eu == ev:
            continue
        entity_pair_deltas[(eu, ev)] = money(entity_pair_deltas[(eu, ev)] + delta)

    family_direct: list[dict] = []
    processed_pairs: set[frozenset[str]] = set()
    for eu, ev in list(entity_pair_deltas.keys()):
        pair_key = frozenset({eu, ev})
        if pair_key in processed_pairs:
            continue
        processed_pairs.add(pair_key)

        net = money(entity_pair_deltas.get((eu, ev), Decimal("0.00")) - entity_pair_deltas.get((ev, eu), Decimal("0.00")))
        if net > EPSILON:
            src_id, dst_id, amt = eu, ev, net
        elif net < -EPSILON:
            src_id, dst_id, amt = ev, eu, money(-net)
        else:
            continue

        from_ent = entities[src_id]
        to_ent = entities[dst_id]

        from_dir_weights: list[tuple[UUID, Decimal]] = []
        for m in from_ent["members"]:
            uid = m["user_id"]
            member_net = sum(
                (pair_deltas.get((uid, other), Decimal("0.00")) - pair_deltas.get((other, uid), Decimal("0.00")))
                for other in to_ent["member_ids"]
            )
            if member_net > EPSILON:
                from_dir_weights.append((uid, money(member_net)))
        if not from_dir_weights:
            from_dir_weights = [
                (m["user_id"], money(-m["net_balance"]))
                for m in from_ent["members"]
                if m["net_balance"] < -EPSILON
            ]
        from_allocs = allocate_weighted(amt, from_dir_weights)

        to_dir_weights: list[tuple[UUID, Decimal]] = []
        for m in to_ent["members"]:
            uid = m["user_id"]
            member_cred = sum(
                (pair_deltas.get((other, uid), Decimal("0.00")) - pair_deltas.get((uid, other), Decimal("0.00")))
                for other in from_ent["member_ids"]
            )
            if member_cred > EPSILON:
                to_dir_weights.append((uid, money(member_cred)))
        if not to_dir_weights:
            to_dir_weights = [
                (m["user_id"], money(m["net_balance"]))
                for m in to_ent["members"]
                if m["net_balance"] > EPSILON
            ]
        to_allocs = allocate_weighted(amt, to_dir_weights)

        family_direct.append({
            "from_entity_id": src_id,
            "to_entity_id": dst_id,
            "from_is_family": from_ent["is_family"],
            "to_is_family": to_ent["is_family"],
            "from_family_id": from_ent["family_id"],
            "to_family_id": to_ent["family_id"],
            "from_user_id": _pick_representative(from_ent, "debtor"),
            "to_user_id": _pick_representative(to_ent, "creditor"),
            "from_name": from_ent["name"],
            "to_name": to_ent["name"],
            "amount": amt,
            "from_members": _attach_contributions(from_ent["members"], from_allocs),
            "to_members": _attach_contributions(to_ent["members"], to_allocs),
        })

    family_direct.sort(key=lambda item: item["amount"], reverse=True)
    return family_balances, family_direct, family_simplified


def compute_financial_snapshot(session: Session, group_id: UUID, current_user_id: UUID | None = None, exclude_settlement_id: UUID | None = None, check_access: bool = True) -> dict:
    if check_access and current_user_id:
        get_group_and_role(session, group_id, current_user_id)
    member_rows = _load_members(session, group_id)
    financial_totals = _load_financial_totals(session, group_id, exclude_settlement_id)
    pair_deltas = _load_pair_deltas(session, group_id, exclude_settlement_id)
    balances = _balances_from_totals(financial_totals, member_rows, current_user_id)
    users = {
        balance["user_id"]: (balance["full_name"], balance["email"])
        for balance in balances
    }
    direct = []
    processed: set[frozenset[UUID]] = set()
    for a, b in pair_deltas:
        if a == b:
            continue
        key = frozenset({a, b})
        if key in processed:
            continue
        processed.add(key)
        net = money(pair_deltas.get((a, b), Decimal("0")) - pair_deltas.get((b, a), Decimal("0")))
        if net > EPSILON:
            source, target, amount = a, b, net
        elif net < -EPSILON:
            source, target, amount = b, a, money(-net)
        else:
            continue
        direct.append({
            "from_user_id": source,
            "to_user_id": target,
            "from_name": _user_name(users.get(source)),
            "to_name": _user_name(users.get(target)),
            "amount": amount,
        })
    direct.sort(key=lambda item: item["amount"], reverse=True)

    families = list_group_families(session, group_id, user_id=current_user_id, check_access=False)
    family_balances, family_direct, family_simplified = compute_family_financials(
        balances, pair_deltas, families, current_user_id=current_user_id
    )

    return {
        "balances": balances,
        "direct": direct,
        "simplified": simplify_balances(balances),
        "families": families,
        "family_balances": family_balances,
        "family_direct": family_direct,
        "family_simplified": family_simplified,
    }


def compute_group_overview_financial(session: Session, group_id: UUID, current_user_id: UUID) -> dict:
    financial_totals = _load_financial_totals(session, group_id)
    balances = _balances_from_totals(financial_totals, current_user_id=current_user_id)
    return {"balances": balances, "simplified": simplify_balances(balances)}


def compute_balances(session: Session, group_id: UUID, current_user_id: UUID | None = None, exclude_settlement_id: UUID | None = None) -> list[dict]:
    if current_user_id:
        get_group_and_role(session, group_id, current_user_id)
    return compute_financial_snapshot(session, group_id, current_user_id=current_user_id, exclude_settlement_id=exclude_settlement_id, check_access=False)["balances"]


def compute_pair_debts(session: Session, group_id: UUID, exclude_settlement_id: UUID | None = None) -> list[dict]:
    return compute_financial_snapshot(session, group_id, exclude_settlement_id=exclude_settlement_id, check_access=False)["direct"]
