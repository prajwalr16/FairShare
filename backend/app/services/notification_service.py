from __future__ import annotations

import logging
from collections import defaultdict
from decimal import Decimal
from typing import TYPE_CHECKING, Iterable
from uuid import UUID

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models import Group, GroupMember, PushToken

if TYPE_CHECKING:
    from fastapi import BackgroundTasks

logger = logging.getLogger(__name__)

EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send"


def register_push_token(session: Session, user_id: UUID, token: str, platform: str | None = None) -> PushToken:
    clean_token = token.strip()
    existing = session.scalar(select(PushToken).where(PushToken.token == clean_token))
    if existing:
        existing.user_id = user_id
        if platform:
            existing.platform = platform.strip().lower()
        session.commit()
        session.refresh(existing)
        return existing

    push_token = PushToken(user_id=user_id, token=clean_token, platform=platform.strip().lower() if platform else None)
    session.add(push_token)
    session.commit()
    session.refresh(push_token)
    return push_token


def _send_expo_batch(messages: list[dict]) -> None:
    if not messages:
        return
    try:
        with httpx.Client(timeout=4.0) as client:
            resp = client.post(EXPO_PUSH_URL, json=messages)
            if resp.status_code >= 400:
                logger.warning("Expo push failed with status %s: %s", resp.status_code, resp.text)
    except Exception as exc:
        logger.warning("Expo push exception: %s", exc)


def _dispatch_messages(messages: list[dict], background_tasks: BackgroundTasks | None) -> None:
    if not messages:
        return
    if background_tasks is not None:
        background_tasks.add_task(_send_expo_batch, messages)
    else:
        _send_expo_batch(messages)


def notify_group_expense(
    session: Session,
    group_id: UUID,
    payer_id: UUID,
    payer_name: str | None,
    expense_title: str,
    amount: Decimal | float | int,
    currency: str = "INR",
    background_tasks: BackgroundTasks | None = None,
) -> None:
    try:
        group = session.get(Group, group_id)
        group_name = group.name if group else "Group"
        resolved_currency = (group.currency if group and group.currency else currency) or "INR"
        sender_label = payer_name.strip() if payer_name and payer_name.strip() else "A member"

        other_members = session.scalars(
            select(GroupMember.user_id).where(
                GroupMember.group_id == group_id,
                GroupMember.user_id.is_not(None),
                GroupMember.user_id != payer_id,
                GroupMember.status == "active",
            )
        ).all()
        recipient_user_ids = [uid for uid in other_members if uid]
        if not recipient_user_ids:
            return

        tokens = session.scalars(
            select(PushToken.token).where(PushToken.user_id.in_(recipient_user_ids))
        ).all()
        if not tokens:
            return

        formatted_amount = f"{resolved_currency} {Decimal(amount):,.2f}"
        title = f"{group_name} • New Expense"
        body = f"{sender_label} added '{expense_title}' ({formatted_amount})"

        messages = [
            {
                "to": tok,
                "sound": "default",
                "title": title,
                "body": body,
                "data": {"groupId": str(group_id), "type": "expense"},
            }
            for tok in tokens
        ]
        _dispatch_messages(messages, background_tasks)
    except Exception as exc:
        logger.warning("Error preparing group expense notification: %s", exc)


def notify_settlement(
    session: Session,
    group_id: UUID,
    from_user_id: UUID,
    payer_name: str | None,
    to_user_id: UUID,
    amount: Decimal | float | int,
    currency: str = "INR",
    background_tasks: BackgroundTasks | None = None,
) -> None:
    del from_user_id
    try:
        group = session.get(Group, group_id)
        group_name = group.name if group else "Group"
        resolved_currency = (group.currency if group and group.currency else currency) or "INR"
        sender_label = payer_name.strip() if payer_name and payer_name.strip() else "Someone"

        tokens = session.scalars(
            select(PushToken.token).where(PushToken.user_id == to_user_id)
        ).all()
        if not tokens:
            return

        formatted_amount = f"{resolved_currency} {Decimal(amount):,.2f}"
        title = f"{group_name} • Payment Received"
        body = f"{sender_label} paid you {formatted_amount}"

        messages = [
            {
                "to": tok,
                "sound": "default",
                "title": title,
                "body": body,
                "data": {"groupId": str(group_id), "type": "settlement"},
            }
            for tok in tokens
        ]
        _dispatch_messages(messages, background_tasks)
    except Exception as exc:
        logger.warning("Error preparing settlement notification: %s", exc)


def notify_family_settlement_batch(
    session: Session,
    group_id: UUID,
    fallback_payer_name: str | None,
    rows: Iterable,
    currency: str = "INR",
    background_tasks: BackgroundTasks | None = None,
) -> None:
    """Coalesce a multi-leg family settlement batch into one push per recipient."""
    try:
        row_list = list(rows)
        if not row_list:
            return

        totals_by_recipient: dict[UUID, Decimal] = defaultdict(lambda: Decimal("0.00"))
        payer_label = fallback_payer_name.strip() if fallback_payer_name and fallback_payer_name.strip() else None
        for row in row_list:
            to_uid = getattr(row, "to_user_id", None)
            if to_uid:
                totals_by_recipient[to_uid] += Decimal(str(getattr(row, "amount", 0) or 0))
            if not payer_label:
                candidate = getattr(row, "paid_by_name", None) or getattr(row, "family_from_name", None)
                if candidate and str(candidate).strip():
                    payer_label = str(candidate).strip()

        if not totals_by_recipient:
            return

        group_uuid = UUID(str(group_id))
        group = session.get(Group, group_uuid)
        group_name = group.name if group else "Group"
        resolved_currency = (group.currency if group and group.currency else currency) or "INR"
        sender_label = payer_label or "Someone"

        token_rows = session.execute(
            select(PushToken.user_id, PushToken.token).where(
                PushToken.user_id.in_(list(totals_by_recipient.keys()))
            )
        ).all()
        if not token_rows:
            return

        messages: list[dict] = []
        for recipient_uid, tok in token_rows:
            amt = totals_by_recipient.get(recipient_uid, Decimal("0.00"))
            formatted_amount = f"{resolved_currency} {amt:,.2f}"
            messages.append(
                {
                    "to": tok,
                    "sound": "default",
                    "title": f"{group_name} • Payment Received",
                    "body": f"{sender_label} paid you {formatted_amount}",
                    "data": {"groupId": str(group_uuid), "type": "settlement"},
                }
            )
        _dispatch_messages(messages, background_tasks)
    except Exception as exc:
        logger.warning("Error preparing family settlement notifications: %s", exc)
