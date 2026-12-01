from __future__ import annotations

from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from ..models import GroupFamily, GroupFamilyMember, GroupMember, User
from .permissions import get_group_and_role, require_permission


def _member_display_name(member: GroupMember | None, user: User | None) -> str:
    if member and member.display_name and member.display_name.strip():
        return member.display_name.strip()
    if user and user.full_name and user.full_name.strip():
        return user.full_name.strip()
    return "Member"


def _load_active_member_map(session: Session, group_id: UUID) -> dict[UUID, tuple[GroupMember, User | None]]:
    rows = session.execute(
        select(GroupMember, User)
        .outerjoin(User, User.id == GroupMember.user_id)
        .where(GroupMember.group_id == group_id, GroupMember.status == "active")
    ).all()
    return {member.user_id: (member, user) for member, user in rows if member.user_id is not None}


def _serialize_families(
    session: Session,
    group_id: UUID,
    families: list[GroupFamily],
    current_user_id: UUID | None = None,
) -> list[dict]:
    if not families:
        return []

    family_ids = [f.id for f in families]
    fam_member_rows = session.scalars(
        select(GroupFamilyMember)
        .where(GroupFamilyMember.family_id.in_(family_ids))
        .order_by(GroupFamilyMember.created_at.asc())
    ).all()

    active_map = _load_active_member_map(session, group_id)

    # Also resolve any users no longer in active GroupMember (defensive fallback)
    missing_uids = {fm.user_id for fm in fam_member_rows if fm.user_id not in active_map}
    if missing_uids:
        extra_users = session.scalars(select(User).where(User.id.in_(missing_uids))).all()
        extra_map = {u.id: u for u in extra_users}
    else:
        extra_map = {}

    members_by_family: dict[UUID, list[GroupFamilyMember]] = {fid: [] for fid in family_ids}
    for row in fam_member_rows:
        members_by_family.setdefault(row.family_id, []).append(row)

    result: list[dict] = []
    for fam in families:
        members_out: list[dict] = []
        head_name: str | None = None
        for fm in members_by_family.get(fam.id, []):
            pair = active_map.get(fm.user_id)
            member_obj = pair[0] if pair else None
            user_obj = pair[1] if pair else extra_map.get(fm.user_id)
            name = _member_display_name(member_obj, user_obj)
            is_head = bool(fam.head_user_id and fm.user_id == fam.head_user_id)
            if is_head:
                head_name = name
            raw_email = user_obj.email if user_obj else (member_obj.email if member_obj else None)
            members_out.append(
                {
                    "user_id": fm.user_id,
                    "full_name": name,
                    "email": raw_email if (current_user_id and fm.user_id == current_user_id) else None,
                    "is_placeholder": bool(member_obj.is_placeholder) if member_obj else False,
                    "is_head": is_head,
                }
            )
        # Keep Head first in list, then alphabetical
        members_out.sort(key=lambda item: (0 if item["is_head"] else 1, (item["full_name"] or "").lower()))
        result.append(
            {
                "id": fam.id,
                "group_id": fam.group_id,
                "name": fam.name,
                "head_user_id": fam.head_user_id,
                "head_name": head_name,
                "members": members_out,
                "created_at": fam.created_at,
                "updated_at": fam.updated_at,
            }
        )
    return result


def list_group_families(session: Session, group_id: UUID, user_id: UUID | None = None, check_access: bool = True) -> list[dict]:
    if check_access and user_id is not None:
        get_group_and_role(session, group_id, user_id)

    families = list(
        session.scalars(
            select(GroupFamily)
            .where(GroupFamily.group_id == group_id)
            .order_by(GroupFamily.created_at.asc(), GroupFamily.name.asc())
        ).all()
    )
    return _serialize_families(session, group_id, families, current_user_id=user_id)


def _default_family_name(head_display_name: str) -> str:
    base = (head_display_name or "").strip() or "Member"
    suffix = "'s Group"
    max_base = max(1, 80 - len(suffix))
    return f"{base[:max_base]}{suffix}"


def _validate_family_payload(
    session: Session,
    group_id: UUID,
    name: str | None,
    member_user_ids: list[UUID],
    head_user_id: UUID | None,
    exclude_family_id: UUID | None = None,
) -> tuple[str, list[UUID], UUID]:
    unique_ids: list[UUID] = []
    for uid in member_user_ids:
        if uid not in unique_ids:
            unique_ids.append(uid)
    if not unique_ids:
        raise HTTPException(status_code=400, detail="Select at least one member for the member group.")

    active_map = _load_active_member_map(session, group_id)
    missing = [uid for uid in unique_ids if uid not in active_map]
    if missing:
        raise HTTPException(status_code=400, detail="All members in this member group must be active group members.")

    if head_user_id is None:
        raise HTTPException(status_code=400, detail="Group lead / default payer is required.")
    if head_user_id not in unique_ids:
        raise HTTPException(status_code=400, detail="Group lead must be a member of the member group.")

    clean_name = (name or "").strip()
    if not clean_name:
        head_member, head_user = active_map[head_user_id]
        clean_name = _default_family_name(_member_display_name(head_member, head_user))

    # Ensure each member belongs to at most one member group in this shared group
    conflict_stmt = (
        select(GroupFamilyMember, GroupFamily.name)
        .join(GroupFamily, GroupFamily.id == GroupFamilyMember.family_id)
        .where(
            GroupFamilyMember.group_id == group_id,
            GroupFamilyMember.user_id.in_(unique_ids),
        )
    )
    if exclude_family_id is not None:
        conflict_stmt = conflict_stmt.where(GroupFamilyMember.family_id != exclude_family_id)

    conflict = session.execute(conflict_stmt).first()
    if conflict is not None:
        fm_row, other_family_name = conflict
        pair = active_map.get(fm_row.user_id)
        member_label = _member_display_name(pair[0], pair[1]) if pair else "Member"
        raise HTTPException(
            status_code=409,
            detail=f"{member_label} already belongs to '{other_family_name}'. Remove them from that member group first.",
        )

    return clean_name, unique_ids, head_user_id


def create_group_family(
    session: Session,
    group_id: UUID,
    caller_id: UUID,
    name: str | None,
    member_user_ids: list[UUID],
    head_user_id: UUID,
) -> dict:
    _, role = get_group_and_role(session, group_id, caller_id)
    require_permission(role, "money", "Viewers cannot create or manage member groups.")

    clean_name, unique_ids, valid_head = _validate_family_payload(
        session, group_id, name, member_user_ids, head_user_id
    )

    family = GroupFamily(
        group_id=group_id,
        name=clean_name,
        head_user_id=valid_head,
        created_by=caller_id,
    )
    session.add(family)
    session.flush()

    for uid in unique_ids:
        session.add(
            GroupFamilyMember(
                family_id=family.id,
                group_id=group_id,
                user_id=uid,
            )
        )

    session.commit()
    session.refresh(family)
    return _serialize_families(session, group_id, [family], current_user_id=caller_id)[0]


def update_group_family(
    session: Session,
    group_id: UUID,
    family_id: UUID,
    caller_id: UUID,
    name: str | None,
    member_user_ids: list[UUID],
    head_user_id: UUID,
) -> dict:
    _, role = get_group_and_role(session, group_id, caller_id)
    require_permission(role, "money", "Viewers cannot edit member groups.")

    family = session.scalar(
        select(GroupFamily).where(GroupFamily.id == family_id, GroupFamily.group_id == group_id)
    )
    if family is None:
        raise HTTPException(status_code=404, detail="Member group not found.")

    clean_name, unique_ids, valid_head = _validate_family_payload(
        session,
        group_id,
        name,
        member_user_ids,
        head_user_id,
        exclude_family_id=family_id,
    )

    family.name = clean_name
    family.head_user_id = valid_head

    session.execute(delete(GroupFamilyMember).where(GroupFamilyMember.family_id == family_id))
    session.flush()
    for uid in unique_ids:
        session.add(
            GroupFamilyMember(
                family_id=family.id,
                group_id=group_id,
                user_id=uid,
            )
        )

    session.commit()
    session.refresh(family)
    return _serialize_families(session, group_id, [family], current_user_id=caller_id)[0]


def delete_group_family(session: Session, group_id: UUID, family_id: UUID, caller_id: UUID) -> None:
    _, role = get_group_and_role(session, group_id, caller_id)
    require_permission(role, "money", "Viewers cannot remove member groups.")

    family = session.scalar(
        select(GroupFamily).where(GroupFamily.id == family_id, GroupFamily.group_id == group_id)
    )
    if family is None:
        raise HTTPException(status_code=404, detail="Member group not found.")

    session.delete(family)
    session.commit()


def remove_user_from_group_families(session: Session, group_id: UUID, user_id: UUID) -> None:
    """Clean up family membership and reassign head reference if members remain."""
    families_headed = list(
        session.scalars(
            select(GroupFamily).where(GroupFamily.group_id == group_id, GroupFamily.head_user_id == user_id)
        ).all()
    )
    for fam in families_headed:
        fam.head_user_id = None
    session.execute(
        delete(GroupFamilyMember).where(
            GroupFamilyMember.group_id == group_id,
            GroupFamilyMember.user_id == user_id,
        )
    )
    session.flush()
    # Prune empty families and reassign head for any surviving family that lost its head
    remaining_rows = list(
        session.scalars(
            select(GroupFamilyMember)
            .where(GroupFamilyMember.group_id == group_id)
            .order_by(GroupFamilyMember.created_at.asc())
        ).all()
    )
    first_member_by_fam: dict[UUID, UUID] = {}
    for row in remaining_rows:
        first_member_by_fam.setdefault(row.family_id, row.user_id)

    all_families = session.scalars(select(GroupFamily).where(GroupFamily.group_id == group_id)).all()
    for fam in all_families:
        replacement_head = first_member_by_fam.get(fam.id)
        if replacement_head is None:
            session.delete(fam)
        elif fam.head_user_id is None:
            fam.head_user_id = replacement_head
