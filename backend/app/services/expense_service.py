from __future__ import annotations

from datetime import datetime, timezone
from decimal import Decimal
from fractions import Fraction
from uuid import UUID, uuid4

from fastapi import HTTPException
from sqlalchemy import and_, delete, insert, select
from sqlalchemy.orm import Session

from ..models import Expense, ExpenseSplit, Group, GroupMember, Trip, TripStop, User
from ..repositories.expense_repository import get_expense, list_expenses
from ..schemas.expense import SUPPORTED_EXPENSE_CATEGORIES
from .permissions import get_group_and_role, require_permission
from .split_calculator import (
    SplitInput,
    accumulate_rounding_surplus,
    calculate_splits,
    q2,
    to_cents,
    validate_split,
)


def _split_inputs(entries) -> list[SplitInput]:
    return [SplitInput(str(item.user_id), Decimal(item.value)) for item in entries]


def _load_group_rounding_surpluses(
    session: Session,
    group_id: UUID,
    exclude_expense_id: UUID | None = None,
) -> dict[str, Fraction]:
    """Compute each member's cumulative Equal-split rounding surplus in cents."""
    stmt = (
        select(
            Expense.id,
            Expense.amount,
            ExpenseSplit.user_id,
            ExpenseSplit.amount,
        )
        .join(ExpenseSplit, ExpenseSplit.expense_id == Expense.id)
        .where(Expense.group_id == group_id, Expense.split_type == "Equal")
    )
    if exclude_expense_id is not None:
        stmt = stmt.where(Expense.id != exclude_expense_id)

    by_expense: dict[UUID, tuple[int, list[tuple[str, int]]]] = {}
    for exp_id, exp_amount, uid, split_amount in session.execute(stmt).all():
        entry = by_expense.setdefault(exp_id, (to_cents(Decimal(exp_amount)), []))
        entry[1].append((str(uid), to_cents(Decimal(split_amount))))

    surpluses: dict[str, Fraction] = {}
    for total_cents, split_pairs in by_expense.values():
        accumulate_rounding_surplus(surpluses, total_cents, split_pairs)
    return surpluses


def _calculate_and_validate(
    amount: Decimal,
    split_type: str,
    entries,
    session: Session | None = None,
    group_id: UUID | None = None,
    exclude_expense_id: UUID | None = None,
) -> list:
    amount = q2(Decimal(amount))
    inputs = _split_inputs(entries)
    error = validate_split(split_type, amount, inputs)
    if error:
        raise HTTPException(status_code=400, detail=error)
    bias_scores: dict[str, Fraction] | None = None
    if session is not None and group_id is not None and split_type.strip().capitalize() == "Equal":
        bias_scores = _load_group_rounding_surpluses(session, group_id, exclude_expense_id=exclude_expense_id)
    try:
        calculated = calculate_splits(split_type, amount, inputs, bias_scores=bias_scores)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if sum((item.amount for item in calculated), Decimal("0")) != amount:
        raise HTTPException(status_code=400, detail="Split amounts must equal the expense total.")
    return calculated


def _participant_ids(paid_by: UUID, entries, caller_id: UUID | None = None) -> set[UUID]:
    ids = {
        item.user_id if isinstance(item.user_id, UUID) else UUID(str(item.user_id))
        for item in entries
    }
    ids.add(paid_by)
    if caller_id:
        ids.add(caller_id)
    return ids


def _load_write_context(session: Session, expense_id: UUID, participant_ids: set[UUID]):
    membership_join = and_(
        GroupMember.group_id == Group.id,
        GroupMember.status == "active",
        GroupMember.user_id.in_(participant_ids),
    )
    rows = session.execute(
        select(Expense, Group, GroupMember.user_id, GroupMember.role)
        .join(Group, Group.id == Expense.group_id)
        .outerjoin(GroupMember, membership_join)
        .where(Expense.id == expense_id)
    ).all()
    return rows


def _validate_participants(
    session: Session,
    group_id: UUID,
    paid_by: UUID,
    entries: list[SplitInput],
) -> None:
    ids = {UUID(item.user_id) for item in entries}
    ids.add(paid_by)
    members = session.scalars(
        select(GroupMember.user_id).where(
            GroupMember.group_id == group_id,
            GroupMember.status == "active",
            GroupMember.user_id.in_(ids),
        )
    ).all()
    active_ids = {item for item in members if item}
    if missing := ids - active_ids:
        raise HTTPException(
            status_code=400,
            detail="All payers and split participants must be active group members.",
        )


def _resolve_location(
    session: Session,
    group_id: UUID,
    location_name: str | None,
    journey_stop_id: UUID | None,
    latitude: float | None,
    longitude: float | None,
) -> tuple[str | None, UUID | None, float | None, float | None]:
    clean_name = location_name.strip() if location_name else None

    if journey_stop_id is not None:
        stop = session.scalar(
            select(TripStop)
            .join(Trip, Trip.id == TripStop.trip_id)
            .where(
                TripStop.id == journey_stop_id,
                Trip.group_id == group_id,
            )
        )
        if stop is None:
            raise HTTPException(
                status_code=400,
                detail="The selected Journey place does not belong to this group.",
            )

        # Treat the Journey place as the authoritative location metadata.
        clean_name = stop.name.strip()
        latitude = stop.latitude
        longitude = stop.longitude

    return clean_name or None, journey_stop_id, latitude, longitude


def create_expense(
    session: Session,
    group_id: UUID,
    title: str,
    amount: Decimal,
    paid_by: UUID,
    split_type: str,
    category: str,
    entries,
    caller: User,
    location_name: str | None = None,
    journey_stop_id: UUID | None = None,
    latitude: float | None = None,
    longitude: float | None = None,
    expense_date: datetime | None = None,
    notes: str | None = None,
) -> Expense:
    group, role = get_group_and_role(session, group_id, caller.id)
    require_permission(role, "money", "Viewers cannot create expenses.")

    clean_title = title.strip()
    if not clean_title:
        raise HTTPException(status_code=400, detail="Expense title is required.")

    clean_category = category.strip().title()
    if clean_category not in SUPPORTED_EXPENSE_CATEGORIES:
        raise HTTPException(status_code=400, detail="Unsupported expense category.")

    inputs = _split_inputs(entries)
    amount = q2(Decimal(amount))
    _validate_participants(session, group_id, paid_by, inputs)
    calculated = _calculate_and_validate(amount, split_type, entries, session=session, group_id=group_id)

    resolved_name, resolved_stop_id, resolved_lat, resolved_lon = _resolve_location(
        session,
        group_id,
        location_name,
        journey_stop_id,
        latitude,
        longitude,
    )

    clean_notes = notes.strip() if notes else None
    expense = Expense(
        id=uuid4(),
        group_id=group.id,
        title=clean_title,
        amount=amount,
        paid_by=paid_by,
        split_type=split_type.strip().capitalize(),
        category=clean_category,
        notes=clean_notes or None,
        location_name=resolved_name,
        journey_stop_id=resolved_stop_id,
        latitude=resolved_lat,
        longitude=resolved_lon,
        expense_date=expense_date or datetime.now(timezone.utc),
    )
    session.add(expense)
    session.add_all(
        [
            ExpenseSplit(
                expense_id=expense.id,
                user_id=UUID(item.user_id),
                amount=q2(item.amount),
            )
            for item in calculated
        ]
    )
    session.commit()
    return expense


def list_group_expenses(
    session: Session,
    group_id: UUID,
    user_id: UUID,
    limit: int | None = None,
    category: str | None = None,
    scope: str = "all",
    paid_by: UUID | None = None,
) -> list[Expense]:
    get_group_and_role(session, group_id, user_id)
    if scope not in {"all", "mine"}:
        raise HTTPException(status_code=400, detail="Invalid expense scope.")
    if category and category != "All" and category not in SUPPORTED_EXPENSE_CATEGORIES:
        raise HTTPException(status_code=400, detail="Unsupported expense category.")
    return list_expenses(session, group_id, limit, category, scope, user_id, paid_by=paid_by)


def get_details(
    session: Session,
    expense_id: UUID,
    user_id: UUID,
) -> tuple[Expense, list[ExpenseSplit]]:
    membership_join = and_(
        GroupMember.group_id == Group.id,
        GroupMember.user_id == user_id,
        GroupMember.status == "active",
    )
    rows = session.execute(
        select(Expense, ExpenseSplit)
        .join(Group, Group.id == Expense.group_id)
        .outerjoin(GroupMember, membership_join)
        .outerjoin(ExpenseSplit, ExpenseSplit.expense_id == Expense.id)
        .where(
            Expense.id == expense_id,
            (Group.owner_id == user_id) | GroupMember.id.is_not(None),
        )
        .order_by(ExpenseSplit.created_at.asc())
    ).all()

    if not rows:
        if session.scalar(select(Expense.id).where(Expense.id == expense_id)) is None:
            raise HTTPException(status_code=404, detail="Expense not found.")
        raise HTTPException(
            status_code=403,
            detail="You are not an active member of this group.",
        )

    expense = rows[0][0]
    splits = [split for _, split in rows if split is not None]
    return expense, splits


def _replace_splits(session: Session, expense_id: UUID, calculated: list) -> None:
    rows = [
        {
            "id": uuid4(),
            "expense_id": expense_id,
            "user_id": UUID(item.user_id),
            "amount": q2(item.amount),
            "created_at": datetime.now(timezone.utc),
        }
        for item in calculated
    ]
    session.execute(delete(ExpenseSplit).where(ExpenseSplit.expense_id == expense_id))
    session.execute(insert(ExpenseSplit), rows)


def update_expense(
    session: Session,
    expense_id: UUID,
    title: str,
    amount: Decimal,
    paid_by: UUID,
    split_type: str,
    category: str,
    entries,
    caller_id: UUID,
    location_name: str | None = None,
    journey_stop_id: UUID | None = None,
    latitude: float | None = None,
    longitude: float | None = None,
    expense_date: datetime | None = None,
    notes: str | None = None,
) -> Expense:
    clean_title = title.strip()
    if not clean_title:
        raise HTTPException(status_code=400, detail="Expense title is required.")

    clean_category = category.strip().title()
    if clean_category not in SUPPORTED_EXPENSE_CATEGORIES:
        raise HTTPException(status_code=400, detail="Unsupported expense category.")

    amount = q2(Decimal(amount))
    participant_ids = _participant_ids(paid_by, entries, caller_id)

    rows = _load_write_context(session, expense_id, participant_ids)
    if not rows:
        raise HTTPException(status_code=404, detail="Expense not found.")

    expense, group = rows[0][0], rows[0][1]
    membership_roles = {row[2]: row[3] for row in rows if row[2]}
    caller_role = "owner" if group.owner_id == caller_id else membership_roles.get(caller_id)

    if caller_role is None:
        raise HTTPException(
            status_code=403,
            detail="You are not an active member of this group.",
        )

    require_permission(caller_role, "money", "Viewers cannot edit expenses.")

    required_participants = participant_ids - {caller_id}
    missing = required_participants - set(membership_roles)
    if missing:
        raise HTTPException(
            status_code=400,
            detail="All payers and split participants must be active group members.",
        )

    calculated = _calculate_and_validate(
        amount,
        split_type,
        entries,
        session=session,
        group_id=expense.group_id,
        exclude_expense_id=expense.id,
    )

    resolved_name, resolved_stop_id, resolved_lat, resolved_lon = _resolve_location(
        session,
        expense.group_id,
        location_name,
        journey_stop_id,
        latitude,
        longitude,
    )

    if expense.amount != amount:
        expense.previous_amount = expense.amount
    clean_notes = notes.strip() if notes else None
    expense.title = clean_title
    expense.amount = amount
    expense.paid_by = paid_by
    expense.split_type = split_type.strip().capitalize()
    expense.category = clean_category
    expense.notes = clean_notes or None
    expense.location_name = resolved_name
    expense.journey_stop_id = resolved_stop_id
    expense.latitude = resolved_lat
    expense.longitude = resolved_lon
    if expense_date is not None:
        expense.expense_date = expense_date
    expense.updated_at = datetime.now(timezone.utc)

    _replace_splits(session, expense.id, calculated)
    session.commit()
    return expense


def delete_expense(session: Session, expense_id: UUID, caller_id: UUID) -> None:
    expense = get_expense(session, expense_id)
    if expense is None:
        raise HTTPException(status_code=404, detail="Expense not found.")

    _, role = get_group_and_role(session, expense.group_id, caller_id)
    require_permission(role, "money", "Viewers cannot delete expenses.")

    session.delete(expense)
    session.commit()
