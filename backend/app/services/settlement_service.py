from __future__ import annotations

from decimal import Decimal
from uuid import UUID, uuid4

from fastapi import HTTPException
from sqlalchemy.orm import Session
from sqlalchemy import select

from ..models import GroupFamily, GroupFamilyMember, GroupMember, Settlement
from ..repositories.settlement_repository import _enrich_settlements, get_settlement, list_settlements
from .balance_service import EPSILON, allocate_weighted, compute_balances, money
from .permissions import get_group_and_role, require_permission


def _validate_participants(session: Session, group_id: UUID, from_user_id: UUID, to_user_id: UUID) -> None:
    if from_user_id == to_user_id:
        raise HTTPException(status_code=400, detail="Settlement participants must be different.")
    rows = session.scalars(select(GroupMember.user_id).where(
        GroupMember.group_id == group_id,
        GroupMember.status == "active",
        GroupMember.user_id.in_([from_user_id, to_user_id]),
    )).all()
    if set(rows) != {from_user_id, to_user_id}:
        raise HTTPException(status_code=400, detail="Settlement participants must be active group members.")


def _validate_amount(session: Session, group_id: UUID, from_user_id: UUID, to_user_id: UUID, amount: Decimal, exclude_settlement_id: UUID | None = None) -> None:
    balances = compute_balances(session, group_id, exclude_settlement_id=exclude_settlement_id)
    from_balance = next((b["net_balance"] for b in balances if b["user_id"] == from_user_id), Decimal("0"))
    to_balance = next((b["net_balance"] for b in balances if b["user_id"] == to_user_id), Decimal("0"))
    if from_balance >= -EPSILON:
        raise HTTPException(status_code=409, detail="The payer does not currently owe money in this group.")
    if to_balance <= EPSILON:
        raise HTTPException(status_code=409, detail="The recipient is not currently owed money in this group.")
    maximum = money(min(abs(from_balance), to_balance))
    if amount > maximum:
        raise HTTPException(status_code=409, detail=f"Settlement amount exceeds the outstanding debt of {maximum:.2f}.")


def create_settlement(session: Session, group_id: UUID, from_user_id: UUID, to_user_id: UUID, amount: Decimal, note: str | None, caller_id: UUID) -> Settlement:
    _, role = get_group_and_role(session, group_id, caller_id)
    require_permission(role, "money", "Viewers cannot record settlements.")
    _validate_participants(session, group_id, from_user_id, to_user_id)
    amount = money(amount)
    if amount <= 0:
        raise HTTPException(status_code=400, detail="Settlement amount must be greater than 0.")
    _validate_amount(session, group_id, from_user_id, to_user_id, amount)
    settlement = Settlement(group_id=group_id, from_user_id=from_user_id, to_user_id=to_user_id, amount=amount, note=note.strip() if note else None, created_by=caller_id)
    session.add(settlement)
    session.commit()
    return get_settlement(session, group_id, settlement.id) or settlement


def update_settlement(session: Session, group_id: UUID, settlement_id: UUID, amount: Decimal, note: str | None, caller_id: UUID) -> Settlement:
    settlement = get_settlement(session, group_id, settlement_id)
    if settlement is None:
        raise HTTPException(status_code=404, detail="Settlement not found.")
    group, role = get_group_and_role(session, group_id, caller_id)
    require_permission(role, "money", "You do not have permission to edit settlements.")
    if caller_id not in {settlement.created_by, group.owner_id}:
        raise HTTPException(status_code=403, detail="Only the settlement creator or group owner can edit this settlement.")
    amount = money(amount)
    if amount <= 0:
        raise HTTPException(status_code=400, detail="Settlement amount must be greater than 0.")
    _validate_amount(session, group_id, settlement.from_user_id, settlement.to_user_id, amount, exclude_settlement_id=settlement.id)
    settlement.amount = amount
    settlement.note = note.strip() if note else None
    session.commit()
    return get_settlement(session, group_id, settlement.id) or settlement


def delete_settlement(session: Session, group_id: UUID, settlement_id: UUID, caller_id: UUID) -> None:
    settlement = get_settlement(session, group_id, settlement_id)
    if settlement is None:
        raise HTTPException(status_code=404, detail="Settlement not found.")
    group, role = get_group_and_role(session, group_id, caller_id)
    require_permission(role, "money", "You do not have permission to delete settlements.")
    if caller_id not in {settlement.created_by, group.owner_id}:
        raise HTTPException(status_code=403, detail="Only the settlement creator or group owner can delete this settlement.")
    session.delete(settlement)
    session.commit()


def list_group_settlements(session: Session, group_id: UUID, user_id: UUID, limit: int | None = None) -> list[Settlement]:
    get_group_and_role(session, group_id, user_id)
    return list_settlements(session, group_id, limit)


def _resolve_settlement_entity(
    session: Session,
    group_id: UUID,
    family_id: UUID | None,
    user_id: UUID | None,
    role_label: str,
) -> tuple[list[UUID], str | None]:
    if family_id is not None:
        family = session.scalar(
            select(GroupFamily).where(GroupFamily.id == family_id, GroupFamily.group_id == group_id)
        )
        if family is None:
            raise HTTPException(status_code=404, detail=f"{role_label} family not found.")
        raw_member_uids = list(
            session.scalars(
                select(GroupFamilyMember.user_id).where(GroupFamilyMember.family_id == family_id)
            ).all()
        )
        active_uids = list(
            session.scalars(
                select(GroupMember.user_id).where(
                    GroupMember.group_id == group_id,
                    GroupMember.status == "active",
                    GroupMember.user_id.in_(raw_member_uids),
                )
            ).all()
        )
        member_uids = [uid for uid in active_uids if uid is not None]
        if not member_uids:
            raise HTTPException(status_code=400, detail=f"{role_label} family has no active members.")
        return member_uids, family.name

    if user_id is None:
        raise HTTPException(status_code=400, detail=f"{role_label} family or user must be provided.")

    is_active = session.scalar(
        select(GroupMember.user_id).where(
            GroupMember.group_id == group_id,
            GroupMember.status == "active",
            GroupMember.user_id == user_id,
        )
    )
    if is_active is None:
        raise HTTPException(status_code=400, detail=f"{role_label} must be an active group member.")
    return [user_id], None


def create_family_settlement(
    session: Session,
    group_id: UUID,
    caller_id: UUID,
    from_family_id: UUID | None,
    from_user_id: UUID | None,
    to_family_id: UUID | None,
    to_user_id: UUID | None,
    payer_user_id: UUID,
    amount: Decimal,
    note: str | None,
) -> list[Settlement]:
    _, role = get_group_and_role(session, group_id, caller_id)
    require_permission(role, "money", "Viewers cannot record settlements.")

    from_uids, from_family_name = _resolve_settlement_entity(
        session, group_id, from_family_id, from_user_id, "Paying"
    )
    to_uids, to_family_name = _resolve_settlement_entity(
        session, group_id, to_family_id, to_user_id, "Recipient"
    )

    if set(from_uids) & set(to_uids):
        raise HTTPException(status_code=400, detail="Paying and recipient parties cannot overlap.")

    if payer_user_id not in from_uids:
        raise HTTPException(status_code=400, detail="Selected payer must belong to the paying party.")

    amount = money(amount)
    if amount <= 0:
        raise HTTPException(status_code=400, detail="Settlement amount must be greater than 0.")

    balances = compute_balances(session, group_id)
    bal_map: dict[UUID, Decimal] = {b["user_id"]: b["net_balance"] for b in balances}

    from_net = sum((bal_map.get(uid, Decimal("0")) for uid in from_uids), Decimal("0"))
    to_net = sum((bal_map.get(uid, Decimal("0")) for uid in to_uids), Decimal("0"))

    if from_net >= -EPSILON:
        raise HTTPException(status_code=409, detail="The paying party does not currently owe money in this group.")
    if to_net <= EPSILON:
        raise HTTPException(status_code=409, detail="The recipient party is not currently owed money in this group.")

    maximum = money(min(abs(from_net), to_net))
    if amount > maximum:
        raise HTTPException(
            status_code=409,
            detail=f"Settlement amount exceeds the outstanding debt of {maximum:.2f}.",
        )

    debtor_weights = [
        (uid, money(-bal_map[uid]))
        for uid in from_uids
        if bal_map.get(uid, Decimal("0")) < -EPSILON
    ]
    creditor_weights = [
        (uid, money(bal_map[uid]))
        for uid in to_uids
        if bal_map.get(uid, Decimal("0")) > EPSILON
    ]

    from_allocs = allocate_weighted(amount, debtor_weights)
    to_allocs = allocate_weighted(amount, creditor_weights)

    f_queue = sorted(from_allocs.items(), key=lambda x: x[1], reverse=True)
    t_queue = sorted(to_allocs.items(), key=lambda x: x[1], reverse=True)

    batch_id = uuid4()
    clean_note = note.strip() if note else None
    created_rows: list[Settlement] = []

    fi = 0
    ti = 0
    while fi < len(f_queue) and ti < len(t_queue):
        f_uid, f_rem = f_queue[fi]
        t_uid, t_rem = t_queue[ti]
        leg_amt = money(min(f_rem, t_rem))
        if leg_amt > Decimal("0.00"):
            st = Settlement(
                group_id=group_id,
                from_user_id=f_uid,
                to_user_id=t_uid,
                amount=leg_amt,
                note=clean_note,
                settlement_batch_id=batch_id,
                paid_by_user_id=payer_user_id,
                family_from_name=from_family_name,
                family_to_name=to_family_name,
                created_by=caller_id,
            )
            session.add(st)
            created_rows.append(st)

        f_queue[fi] = (f_uid, money(f_rem - leg_amt))
        t_queue[ti] = (t_uid, money(t_rem - leg_amt))
        if f_queue[fi][1] <= Decimal("0.00"):
            fi += 1
        if t_queue[ti][1] <= Decimal("0.00"):
            ti += 1

    if not created_rows:
        raise HTTPException(status_code=400, detail="Unable to compute settlement legs.")

    session.commit()
    for row in created_rows:
        session.refresh(row)
    return _enrich_settlements(session, created_rows)


def delete_settlement_batch(session: Session, group_id: UUID, batch_id: UUID, caller_id: UUID) -> None:
    group, role = get_group_and_role(session, group_id, caller_id)
    require_permission(role, "money", "You do not have permission to delete settlements.")

    rows = list(
        session.scalars(
            select(Settlement).where(
                Settlement.group_id == group_id,
                Settlement.settlement_batch_id == batch_id,
            )
        ).all()
    )
    if not rows:
        raise HTTPException(status_code=404, detail="Family settlement batch not found.")

    allowed_creators = {row.created_by for row in rows if row.created_by} | {group.owner_id}
    if caller_id not in allowed_creators:
        raise HTTPException(
            status_code=403,
            detail="Only the settlement creator or group owner can delete this settlement.",
        )

    for row in rows:
        session.delete(row)
    session.commit()
