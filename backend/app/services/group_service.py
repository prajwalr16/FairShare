from __future__ import annotations

import json
from decimal import Decimal
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import exists, func, select, text
from sqlalchemy.orm import Session

from ..core.security import set_database_user_context
from ..models import Expense, ExpenseSplit, Group, GroupMember, Settlement, Trip, User
from ..repositories.group_repository import list_groups_for_user
from .balance_service import compute_balances, compute_group_overview_financial, money, simplify_balances
from .family_service import remove_user_from_group_families
from .permissions import get_group_and_role, require_permission

SUPPORTED_GROUP_TYPES = {"Trip", "Home", "Friends", "Office", "Other"}
SUPPORTED_ROLES = {"admin", "member", "viewer"}


def create_group(
    session: Session,
    caller: User,
    name: str,
    group_type: str,
    currency: str,
    description: str | None,
    budget: Decimal | None = None,
) -> Group:
    clean_name = name.strip()
    clean_type = group_type.strip()
    clean_currency = currency.strip().upper()
    clean_description = description.strip() if description else None
    if not clean_name:
        raise HTTPException(status_code=400, detail="Group name is required.")
    if clean_type not in SUPPORTED_GROUP_TYPES:
        raise HTTPException(status_code=400, detail="Invalid group type.")
    if len(clean_currency) != 3 or not clean_currency.isalpha():
        raise HTTPException(status_code=400, detail="Currency must be a valid 3-letter code.")

    group = Group(
        owner_id=caller.id,
        name=clean_name,
        type=clean_type,
        currency=clean_currency,
        description=clean_description or None,
        budget=money(budget) if budget is not None else None,
    )
    session.add(group)
    session.flush()

    owner_membership = session.scalar(select(GroupMember).where(GroupMember.group_id == group.id, GroupMember.user_id == caller.id))
    if owner_membership is None:
        session.add(GroupMember(group_id=group.id, user_id=caller.id, email=(caller.email or "").strip().lower(), role="owner", status="active"))

    session.commit()
    return group


def list_groups(session: Session, user_id: UUID) -> list[Group]:
    groups = list_groups_for_user(session, user_id)
    if not groups:
        return []

    group_ids = [g.id for g in groups]

    # Member counts
    member_counts = {
        row.group_id: row.count
        for row in session.execute(
            select(GroupMember.group_id, func.count(GroupMember.id).label("count"))
            .where(GroupMember.group_id.in_(group_ids), GroupMember.status == "active")
            .group_by(GroupMember.group_id)
        )
    }

    # Total expenses per group
    total_expenses = {
        row.group_id: money(row.total)
        for row in session.execute(
            select(Expense.group_id, func.sum(Expense.amount).label("total"))
            .where(Expense.group_id.in_(group_ids))
            .group_by(Expense.group_id)
        )
    }

    # User paid expenses per group
    user_paid_map = {
        row.group_id: money(row.paid)
        for row in session.execute(
            select(Expense.group_id, func.sum(Expense.amount).label("paid"))
            .where(Expense.group_id.in_(group_ids), Expense.paid_by == user_id)
            .group_by(Expense.group_id)
        )
    }

    # User owed splits per group
    user_owed_map = {
        row.group_id: money(row.owed)
        for row in session.execute(
            select(Expense.group_id, func.sum(ExpenseSplit.amount).label("owed"))
            .join(Expense, Expense.id == ExpenseSplit.expense_id)
            .where(Expense.group_id.in_(group_ids), ExpenseSplit.user_id == user_id)
            .group_by(Expense.group_id)
        )
    }

    # User sent settlements per group
    user_sent_map = {
        row.group_id: money(row.sent)
        for row in session.execute(
            select(Settlement.group_id, func.sum(Settlement.amount).label("sent"))
            .where(Settlement.group_id.in_(group_ids), Settlement.from_user_id == user_id)
            .group_by(Settlement.group_id)
        )
    }

    # User received settlements per group
    user_received_map = {
        row.group_id: money(row.received)
        for row in session.execute(
            select(Settlement.group_id, func.sum(Settlement.amount).label("received"))
            .where(Settlement.group_id.in_(group_ids), Settlement.to_user_id == user_id)
            .group_by(Settlement.group_id)
        )
    }

    for g in groups:
        paid = user_paid_map.get(g.id, Decimal("0.00"))
        owed = user_owed_map.get(g.id, Decimal("0.00"))
        sent = user_sent_map.get(g.id, Decimal("0.00"))
        received = user_received_map.get(g.id, Decimal("0.00"))
        net = (paid - owed) + (sent - received)

        g.user_net_balance = net
        g.user_paid = paid
        g.user_owed = owed
        g.total_expenses = total_expenses.get(g.id, Decimal("0.00"))
        g.member_count = member_counts.get(g.id, 1)

    return groups


def get_settings(session: Session, group_id: UUID, user_id: UUID) -> dict:
    group, role = get_group_and_role(session, group_id, user_id)
    return {
        "id": group.id, "owner_id": group.owner_id, "name": group.name, "type": group.type,
        "currency": group.currency, "description": group.description, "budget": group.budget,
        "created_at": group.created_at, "is_owner": group.owner_id == user_id, "role": role,
    }


def _postgres_group_overview(session: Session, group_id: UUID, user_id: UUID) -> dict | None:
    """Build Group Details Overview in one PostgreSQL round trip."""
    sql = text(
        """
        WITH paid AS (
            SELECT e.paid_by AS user_id, SUM(e.amount) AS paid, 0::numeric AS owed, 0::numeric AS sent, 0::numeric AS received
            FROM public.expenses e
            WHERE e.group_id = :group_id
            GROUP BY e.paid_by
        ),
        owed AS (
            SELECT es.user_id, 0::numeric AS paid, SUM(es.amount) AS owed, 0::numeric AS sent, 0::numeric AS received
            FROM public.expense_splits es
            JOIN public.expenses e ON e.id = es.expense_id
            WHERE e.group_id = :group_id
            GROUP BY es.user_id
        ),
        sent AS (
            SELECT s.from_user_id AS user_id, 0::numeric AS paid, 0::numeric AS owed, SUM(s.amount) AS sent, 0::numeric AS received
            FROM public.settlements s
            WHERE s.group_id = :group_id
            GROUP BY s.from_user_id
        ),
        received AS (
            SELECT s.to_user_id AS user_id, 0::numeric AS paid, 0::numeric AS owed, 0::numeric AS sent, SUM(s.amount) AS received
            FROM public.settlements s
            WHERE s.group_id = :group_id
            GROUP BY s.to_user_id
        ),
        totals AS (
            SELECT * FROM paid
            UNION ALL SELECT * FROM owed
            UNION ALL SELECT * FROM sent
            UNION ALL SELECT * FROM received
        ),
        totals_by_user AS (
            SELECT user_id, SUM(paid) AS paid, SUM(owed) AS owed, SUM(sent) AS sent, SUM(received) AS received
            FROM totals
            GROUP BY user_id
        ),
        user_ids AS (
            SELECT user_id FROM totals_by_user
            UNION
            SELECT gm_all.user_id
            FROM public.group_members gm_all
            WHERE gm_all.group_id = :group_id
              AND gm_all.status = 'active'
              AND gm_all.user_id IS NOT NULL
            UNION
            SELECT g_owner.owner_id
            FROM public.groups g_owner
            WHERE g_owner.id = :group_id
            UNION
            SELECT CAST(:user_id AS uuid)
        ),
        balances AS (
            SELECT
                ui.user_id,
                COALESCE(NULLIF(gm_meta.display_name, ''), u.full_name) AS full_name,
                u.email,
                CASE
                    WHEN ui.user_id = g_meta.owner_id THEN 'owner'
                    ELSE COALESCE(NULLIF(gm_meta.role, ''), 'former_member')
                END AS role,
                COALESCE(t.paid, 0)::numeric AS total_paid,
                COALESCE(t.owed, 0)::numeric AS total_owed,
                (COALESCE(t.paid, 0) - COALESCE(t.owed, 0) + COALESCE(t.sent, 0) - COALESCE(t.received, 0))::numeric AS net_balance
            FROM user_ids ui
            JOIN public.groups g_meta ON g_meta.id = :group_id
            LEFT JOIN totals_by_user t ON t.user_id = ui.user_id
            LEFT JOIN public.users u ON u.id = ui.user_id
            LEFT JOIN public.group_members gm_meta
              ON gm_meta.group_id = :group_id
             AND gm_meta.user_id = ui.user_id
             AND gm_meta.status = 'active'
        ),
        recent_expenses AS (
            SELECT COALESCE(jsonb_agg(
                jsonb_build_object(
                    'id', e.id,
                    'group_id', e.group_id,
                    'title', e.title,
                    'amount', e.amount,
                    'split_type', e.split_type,
                    'category', e.category,
                    'paid_by', e.paid_by,
                    'notes', e.notes,
                    'location_name', e.location_name,
                    'journey_stop_id', e.journey_stop_id,
                    'latitude', e.latitude,
                    'longitude', e.longitude,
                    'created_at', e.created_at,
                    'expense_date', e.expense_date,
                    'updated_at', e.updated_at
                ) ORDER BY e.expense_date DESC, e.created_at DESC
            ), '[]'::jsonb) AS data
            FROM (
                SELECT
                    id,
                    group_id,
                    title,
                    amount,
                    split_type,
                    category,
                    paid_by,
                    notes,
                    location_name,
                    journey_stop_id,
                    latitude,
                    longitude,
                    created_at,
                    expense_date,
                    updated_at
                FROM public.expenses
                WHERE group_id = :group_id
                ORDER BY expense_date DESC, created_at DESC
                LIMIT 5
            ) e
        ),
        balance_json AS (
            SELECT COALESCE(jsonb_agg(
                jsonb_build_object(
                    'user_id', b.user_id,
                    'full_name', b.full_name,
                    'email', CASE WHEN b.user_id = CAST(:user_id AS uuid) THEN b.email ELSE NULL END,
                    'role', b.role,
                    'total_paid', b.total_paid,
                    'total_owed', b.total_owed,
                    'net_balance', b.net_balance
                ) ORDER BY CASE WHEN b.user_id = CAST(:user_id AS uuid) THEN 0 ELSE 1 END, lower(COALESCE(b.full_name, ''))
            ), '[]'::jsonb) AS data
            FROM balances b
        ),
        recent_settlements AS (
            SELECT COALESCE(jsonb_agg(
                jsonb_build_object(
                    'id', s.id,
                    'group_id', s.group_id,
                    'from_user_id', s.from_user_id,
                    'to_user_id', s.to_user_id,
                    'amount', s.amount,
                    'note', s.note,
                    'settlement_batch_id', s.settlement_batch_id,
                    'paid_by_user_id', s.paid_by_user_id,
                    'paid_by_name', up.full_name,
                    'family_from_name', s.family_from_name,
                    'family_to_name', s.family_to_name,
                    'created_by', s.created_by,
                    'created_at', s.created_at,
                    'updated_at', s.updated_at,
                    'from_name', COALESCE(uf.full_name, 'Member'),
                    'to_name', COALESCE(ut.full_name, 'Member')
                ) ORDER BY s.created_at DESC
            ), '[]'::jsonb) AS data
            FROM (
                SELECT * FROM public.settlements
                WHERE group_id = :group_id
                ORDER BY created_at DESC
                LIMIT 5
            ) s
            LEFT JOIN public.users uf ON uf.id = s.from_user_id
            LEFT JOIN public.users ut ON ut.id = s.to_user_id
            LEFT JOIN public.users up ON up.id = s.paid_by_user_id
        ),
        recent_activities AS (
            SELECT COALESCE(jsonb_agg(
                jsonb_build_object(
                    'id', ea.id,
                    'group_id', ea.group_id,
                    'expense_id', ea.expense_id,
                    'action', ea.action,
                    'actor_user_id', ea.actor_user_id,
                    'actor_name', ea.actor_name,
                    'title', ea.title,
                    'amount', ea.amount,
                    'previous_amount', ea.previous_amount,
                    'previous_title', ea.previous_title,
                    'category', ea.category,
                    'details', ea.details,
                    'created_at', ea.created_at
                ) ORDER BY ea.created_at DESC
            ), '[]'::jsonb) AS data
            FROM (
                SELECT * FROM public.expense_activities
                WHERE group_id = :group_id
                ORDER BY created_at DESC
                LIMIT 8
            ) ea
        )
        SELECT
            g.id, g.owner_id, g.name, g.type, g.currency, g.description, g.budget, g.created_at,
            CASE WHEN g.owner_id = CAST(:user_id AS uuid) THEN 'owner' ELSE gm.role END AS role,
            bj.data AS balances,
            re.data AS recent_expenses,
            rs.data AS recent_settlements,
            ra.data AS recent_activities
        FROM public.groups g
        LEFT JOIN public.group_members gm
          ON gm.group_id = g.id AND gm.user_id = CAST(:user_id AS uuid) AND gm.status = 'active'
        CROSS JOIN balance_json bj
        CROSS JOIN recent_expenses re
        CROSS JOIN recent_settlements rs
        CROSS JOIN recent_activities ra
        WHERE g.id = :group_id
          AND (g.owner_id = CAST(:user_id AS uuid) OR gm.id IS NOT NULL)
        """
    )
    row = session.execute(sql, {"group_id": str(group_id), "user_id": str(user_id)}).mappings().first()
    if row is None:
        return None

    raw_balances = row["balances"]
    raw_recent = row["recent_expenses"]
    raw_settlements = row["recent_settlements"]
    raw_activities = row["recent_activities"]
    if isinstance(raw_balances, str):
        raw_balances = json.loads(raw_balances)
    if isinstance(raw_recent, str):
        raw_recent = json.loads(raw_recent)
    if isinstance(raw_settlements, str):
        raw_settlements = json.loads(raw_settlements)
    if isinstance(raw_activities, str):
        raw_activities = json.loads(raw_activities)

    balances: list[dict] = []
    for item in raw_balances or []:
        balances.append({
            "user_id": str(item["user_id"]),
            "full_name": item.get("full_name"),
            "email": item.get("email") if str(item.get("user_id")) == str(user_id) else None,
            "role": item.get("role") or "member",
            "total_paid": money(Decimal(str(item.get("total_paid") or 0))),
            "total_owed": money(Decimal(str(item.get("total_owed") or 0))),
            "net_balance": money(Decimal(str(item.get("net_balance") or 0))),
        })

    simplified = simplify_balances(balances)
    return {
        "id": row["id"],
        "owner_id": row["owner_id"],
        "name": row["name"],
        "type": row["type"],
        "currency": row["currency"],
        "description": row["description"],
        "budget": row["budget"],
        "created_at": row["created_at"],
        "is_owner": str(row["owner_id"]) == str(user_id),
        "role": row["role"] if row["role"] in {"owner", "admin", "member", "viewer"} else "member",
        "current_user_balance": next((b for b in balances if b["user_id"] == str(user_id)), None),
        "top_debts": simplified[:3],
        "recent_expenses": raw_recent or [],
        "recent_settlements": raw_settlements or [],
        "recent_activities": raw_activities or [],
    }


def get_overview(session: Session, group_id: UUID, user_id: UUID) -> dict:
    if session.bind is not None and session.bind.dialect.name == "postgresql":
        overview = _postgres_group_overview(session, group_id, user_id)
        if overview is not None:
            return overview
        if session.get(Group, group_id) is None:
            raise HTTPException(status_code=404, detail="Group not found.")
        raise HTTPException(status_code=403, detail="You are not an active member of this group.")

    group, role = get_group_and_role(session, group_id, user_id)
    financial = compute_group_overview_financial(session, group_id, user_id)
    current = next((b for b in financial["balances"] if b["user_id"] == user_id), None)
    from ..models import ExpenseActivity
    from ..repositories.expense_repository import list_expenses
    from ..repositories.settlement_repository import list_settlements
    recent_activities = list(
        session.scalars(
            select(ExpenseActivity)
            .where(ExpenseActivity.group_id == group_id)
            .order_by(ExpenseActivity.created_at.desc())
            .limit(8)
        ).all()
    )
    return {
        "id": group.id, "owner_id": group.owner_id, "name": group.name, "type": group.type,
        "currency": group.currency, "description": group.description, "budget": group.budget,
        "created_at": group.created_at,
        "is_owner": group.owner_id == user_id, "role": role, "current_user_balance": current,
        "top_debts": financial["simplified"][:3], "recent_expenses": list_expenses(session, group_id, limit=5),
        "recent_settlements": list_settlements(session, group_id, limit=5),
        "recent_activities": recent_activities,
    }


def _sync_trip_budget(session: Session, group_id: UUID, budget: Decimal | None) -> None:
    trip = session.scalar(select(Trip).where(Trip.group_id == group_id))
    if trip is not None:
        trip.budget = budget


def update_settings(
    session: Session,
    group_id: UUID,
    user_id: UUID,
    name: str,
    group_type: str,
    currency: str,
    description: str | None,
    budget: Decimal | None = None,
    update_budget_flag: bool = False,
) -> Group:
    group, role = get_group_and_role(session, group_id, user_id)
    require_permission(role, "settings", "Only the group owner can edit group settings.")
    clean_name = name.strip(); clean_type = group_type.strip(); clean_currency = currency.strip().upper(); clean_description = description.strip() if description else None
    if not clean_name: raise HTTPException(status_code=400, detail="Group name is required.")
    if len(clean_name) > 80: raise HTTPException(status_code=400, detail="Group name must be 80 characters or less.")
    if clean_type not in SUPPORTED_GROUP_TYPES: raise HTTPException(status_code=400, detail="Invalid group type.")
    if len(clean_currency) != 3 or not clean_currency.isalpha(): raise HTTPException(status_code=400, detail="Currency must be a valid 3-letter code.")
    if clean_description and len(clean_description) > 500: raise HTTPException(status_code=400, detail="Group description must be 500 characters or less.")
    if clean_currency != (group.currency or "INR").upper():
        from ..models import Expense, Settlement
        has_financial = session.scalar(select(Expense.id).where(Expense.group_id == group_id).limit(1)) is not None
        has_financial = has_financial or session.scalar(select(Settlement.id).where(Settlement.group_id == group_id).limit(1)) is not None
        if has_financial: raise HTTPException(status_code=409, detail="Base currency cannot be changed after expenses or settlements have been recorded.")
    group.name = clean_name; group.type = clean_type; group.currency = clean_currency; group.description = clean_description or None
    if update_budget_flag:
        normalized_budget = money(budget) if budget is not None else None
        group.budget = normalized_budget
        _sync_trip_budget(session, group_id, normalized_budget)
    session.commit(); return group


def update_group_budget(
    session: Session,
    group_id: UUID,
    user_id: UUID,
    budget: Decimal | None,
) -> dict:
    group, role = get_group_and_role(session, group_id, user_id)
    if role not in {"owner", "admin"}:
        raise HTTPException(status_code=403, detail="Only the group owner or an admin can update the group budget.")
    normalized_budget = money(budget) if budget is not None else None
    group.budget = normalized_budget
    _sync_trip_budget(session, group_id, normalized_budget)
    session.commit()
    return get_settings(session, group_id, user_id)


def transfer_ownership(
    session: Session,
    group_id: UUID,
    caller_id: UUID,
    new_owner_id: UUID,
) -> dict:
    group, role = get_group_and_role(session, group_id, caller_id)
    require_permission(role, "settings", "Only the current group owner can transfer ownership.")
    if new_owner_id == group.owner_id:
        raise HTTPException(status_code=400, detail="This member is already the group owner.")

    new_owner_member = session.scalar(
        select(GroupMember).where(
            GroupMember.group_id == group_id,
            GroupMember.user_id == new_owner_id,
            GroupMember.status == "active",
        )
    )
    if new_owner_member is None:
        raise HTTPException(status_code=404, detail="Selected user is not an active member of this group.")
    if new_owner_member.is_placeholder:
        raise HTTPException(
            status_code=400,
            detail="Ownership can only be transferred to a signed-up member who has joined the group.",
        )

    if session.bind is not None and session.bind.dialect.name == "postgresql":
        set_database_user_context(session, caller_id)

    old_owner_member = session.scalar(
        select(GroupMember).where(
            GroupMember.group_id == group_id,
            GroupMember.user_id == group.owner_id,
        )
    )
    if old_owner_member is not None:
        old_owner_member.role = "admin"
        old_owner_member.status = "active"
    else:
        owner_user = session.get(User, group.owner_id)
        session.add(
            GroupMember(
                group_id=group_id,
                user_id=group.owner_id,
                email=((owner_user.email if owner_user else None) or "").strip().lower(),
                role="admin",
                status="active",
            )
        )

    new_owner_member.role = "owner"
    group.owner_id = new_owner_id
    session.commit()
    return get_settings(session, group_id, caller_id)


def list_members(session: Session, group_id: UUID, user_id: UUID) -> list[dict]:
    access = exists(select(GroupMember.id).where(GroupMember.group_id == group_id, GroupMember.user_id == user_id, GroupMember.status == "active"))
    group_owner = exists(select(Group.id).where(Group.id == group_id, Group.owner_id == user_id))
    rows = session.execute(
        select(GroupMember, User)
        .outerjoin(User, User.id == GroupMember.user_id)
        .where(GroupMember.group_id == group_id, access | group_owner)
        .order_by(GroupMember.created_at.asc())
    ).all()
    if not rows:
        if session.scalar(select(Group.id).where(Group.id == group_id)) is None:
            raise HTTPException(status_code=404, detail="Group not found.")
        raise HTTPException(status_code=403, detail="You are not an active member of this group.")
    response = [{
        "id": member.id, "group_id": member.group_id, "user_id": member.user_id,
        "email": member.email if member.user_id == user_id else None,
        "full_name": member.display_name or (user.full_name if user else None),
        "role": member.role, "status": member.status, "created_at": member.created_at,
        "is_placeholder": member.is_placeholder, "display_name": member.display_name,
    } for member, user in rows]
    response.sort(key=lambda item: (0 if item["role"] == "owner" else 1 if item["role"] == "admin" else 2 if item["role"] == "member" else 3, item["created_at"]))
    return response


def update_role(session: Session, group_id: UUID, target_user_id: UUID, role: str, user_id: UUID) -> dict:
    group, caller_role = get_group_and_role(session, group_id, user_id)
    require_permission(caller_role, "roles", "Only the group owner can change member roles.")
    normalized = role.strip().lower()
    if normalized not in SUPPORTED_ROLES: raise HTTPException(status_code=400, detail="Role must be admin, member, or viewer.")
    if target_user_id == group.owner_id: raise HTTPException(status_code=400, detail="The group owner must keep the owner role.")
    member = session.scalar(select(GroupMember).where(GroupMember.group_id == group_id, GroupMember.user_id == target_user_id, GroupMember.status == "active"))
    if member is None: raise HTTPException(status_code=404, detail="The target user is not an active group member.")
    member.role = normalized; session.commit()
    user = session.get(User, member.user_id)
    return {"id": member.id,"group_id": member.group_id,"user_id": member.user_id,"email": member.email if member.user_id == user_id else None,"full_name": member.display_name or (user.full_name if user else None),"role": member.role,"status": member.status,"created_at": member.created_at}


def remove_member(session: Session, group_id: UUID, member_id: UUID, user_id: UUID) -> None:
    group, caller_role = get_group_and_role(session, group_id, user_id); require_permission(caller_role, "members", "You do not have permission to remove members.")
    member = session.scalar(select(GroupMember).where(GroupMember.id == member_id, GroupMember.group_id == group_id))
    if member is None: raise HTTPException(status_code=404, detail="Member not found.")
    if member.user_id == group.owner_id: raise HTTPException(status_code=400, detail="The group owner cannot be removed.")
    if caller_role == "admin" and member.role not in {"member", "viewer"}: raise HTTPException(status_code=403, detail="Admins cannot remove owners or other admins.")
    if member.user_id:
        balances = compute_balances(session, group_id); target = next((b for b in balances if b["user_id"] == member.user_id), None)
        if target and abs(target["net_balance"]) > 0.005: raise HTTPException(status_code=409, detail="This member has an outstanding balance and cannot be removed yet.")
        remove_user_from_group_families(session, group_id, member.user_id)
    session.delete(member); session.commit()


def leave_group(session: Session, group_id: UUID, user_id: UUID) -> None:
    group, _ = get_group_and_role(session, group_id, user_id)
    if group.owner_id == user_id: raise HTTPException(status_code=400, detail="The group owner cannot leave the group. Delete the group or transfer ownership first.")
    balances = compute_balances(session, group_id, user_id); current = next((b for b in balances if b["user_id"] == user_id), None)
    if current and abs(current["net_balance"]) > 0.005: raise HTTPException(status_code=409, detail="Settle your balance before leaving the group.")
    member = session.scalar(select(GroupMember).where(GroupMember.group_id == group_id, GroupMember.user_id == user_id, GroupMember.status == "active"))
    if member is None: raise HTTPException(status_code=404, detail="Membership not found.")
    remove_user_from_group_families(session, group_id, user_id)
    session.delete(member); session.commit()


def delete_group(session: Session, group_id: UUID, user_id: UUID) -> None:
    group, role = get_group_and_role(session, group_id, user_id)
    require_permission(role, "delete_group", "Only the group owner can delete the group.")

    # Group deletion cascades into expenses and settlements at the database
    # level. Refresh the authenticated DB context on the actual service session
    # immediately before the cascade so the viewer-write protection trigger
    # sees the same owner identity that passed the API permission check.
    set_database_user_context(session, user_id)
    session.delete(group)
    session.commit()
