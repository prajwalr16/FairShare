"""Rebalance legacy Equal expense splits with fair per-expense and cumulative rounding.

Revision ID: 0014_rebalance_equal_splits
Revises: 0013_member_subgroups
"""
from __future__ import annotations

from collections import defaultdict
from decimal import Decimal
from fractions import Fraction

from alembic import op
import sqlalchemy as sa

from app.services.split_calculator import (
    SplitInput,
    accumulate_rounding_surplus,
    calculate_splits,
    to_cents,
)

revision = "0014_rebalance_equal_splits"
down_revision = "0013_member_subgroups"
branch_labels = None
depends_on = None


def _rebalance_group_equal_splits(bind) -> None:
    """Recompute unsettled Equal expense splits using cumulative fairness.

    Any user who participates in a recorded settlement AND currently has an
    effectively zero balance (``abs(net) == 0``) is left completely untouched
    so previously settled debts never re-open.
    """
    schema = "public" if bind.dialect.name == "postgresql" else None

    groups_t = sa.table("groups", sa.column("id", sa.Uuid()), schema=schema)
    expenses_t = sa.table(
        "expenses",
        sa.column("id", sa.Uuid()),
        sa.column("group_id", sa.Uuid()),
        sa.column("paid_by", sa.Uuid()),
        sa.column("amount", sa.Numeric(14, 2)),
        sa.column("split_type", sa.String()),
        sa.column("created_at", sa.DateTime()),
        schema=schema,
    )
    splits_t = sa.table(
        "expense_splits",
        sa.column("id", sa.Uuid()),
        sa.column("expense_id", sa.Uuid()),
        sa.column("user_id", sa.Uuid()),
        sa.column("amount", sa.Numeric(14, 2)),
        sa.column("created_at", sa.DateTime()),
        schema=schema,
    )
    settlements_t = sa.table(
        "settlements",
        sa.column("group_id", sa.Uuid()),
        sa.column("from_user_id", sa.Uuid()),
        sa.column("to_user_id", sa.Uuid()),
        sa.column("amount", sa.Numeric(14, 2)),
        schema=schema,
    )

    group_ids = bind.execute(sa.select(groups_t.c.id)).scalars().all()
    for group_id in group_ids:
        equal_expenses = bind.execute(
            sa.select(expenses_t.c.id, expenses_t.c.amount)
            .where(expenses_t.c.group_id == group_id, expenses_t.c.split_type == "Equal")
            .order_by(expenses_t.c.created_at.asc(), expenses_t.c.id.asc())
        ).all()
        if not equal_expenses:
            continue

        settled_rows = bind.execute(
            sa.select(settlements_t.c.from_user_id, settlements_t.c.to_user_id).where(
                settlements_t.c.group_id == group_id
            )
        ).all()

        settlement_users: set[str] = set()
        for from_uid, to_uid in settled_rows:
            if from_uid is not None:
                settlement_users.add(str(from_uid))
            if to_uid is not None:
                settlement_users.add(str(to_uid))

        settled_zero_users: set[str] = set()
        if settlement_users:
            paid_rows = bind.execute(
                sa.select(expenses_t.c.paid_by, sa.func.sum(expenses_t.c.amount))
                .where(expenses_t.c.group_id == group_id)
                .group_by(expenses_t.c.paid_by)
            ).all()
            owed_rows = bind.execute(
                sa.select(splits_t.c.user_id, sa.func.sum(splits_t.c.amount))
                .select_from(
                    splits_t.join(expenses_t, expenses_t.c.id == splits_t.c.expense_id)
                )
                .where(expenses_t.c.group_id == group_id)
                .group_by(splits_t.c.user_id)
            ).all()
            sent_rows = bind.execute(
                sa.select(settlements_t.c.from_user_id, sa.func.sum(settlements_t.c.amount))
                .where(settlements_t.c.group_id == group_id)
                .group_by(settlements_t.c.from_user_id)
            ).all()
            recv_rows = bind.execute(
                sa.select(settlements_t.c.to_user_id, sa.func.sum(settlements_t.c.amount))
                .where(settlements_t.c.group_id == group_id)
                .group_by(settlements_t.c.to_user_id)
            ).all()

            nets_cents: dict[str, int] = defaultdict(int)
            for uid, amt in paid_rows:
                if uid is not None:
                    nets_cents[str(uid)] += to_cents(Decimal(str(amt or 0)))
            for uid, amt in owed_rows:
                if uid is not None:
                    nets_cents[str(uid)] -= to_cents(Decimal(str(amt or 0)))
            for uid, amt in sent_rows:
                if uid is not None:
                    nets_cents[str(uid)] += to_cents(Decimal(str(amt or 0)))
            for uid, amt in recv_rows:
                if uid is not None:
                    nets_cents[str(uid)] -= to_cents(Decimal(str(amt or 0)))

            for uid in settlement_users:
                if abs(nets_cents.get(uid, 0)) == 0:
                    settled_zero_users.add(uid)

        surpluses: dict[str, Fraction] = {}
        for exp_id, exp_amount in equal_expenses:
            split_rows = bind.execute(
                sa.select(splits_t.c.id, splits_t.c.user_id, splits_t.c.amount)
                .where(splits_t.c.expense_id == exp_id)
                .order_by(splits_t.c.created_at.asc(), splits_t.c.id.asc())
            ).all()
            if not split_rows:
                continue

            total_cents = to_cents(Decimal(str(exp_amount)))
            participants = [
                (split_id, str(uid), to_cents(Decimal(str(split_amt))))
                for split_id, uid, split_amt in split_rows
            ]

            if any(uid in settled_zero_users for _, uid, _ in participants):
                accumulate_rounding_surplus(
                    surpluses,
                    total_cents,
                    [(uid, old_cents) for _, uid, old_cents in participants],
                )
                continue

            inputs = [SplitInput(uid, Decimal("1")) for _, uid, _ in participants]
            recalculated = calculate_splits(
                "Equal",
                Decimal(total_cents) / Decimal(100),
                inputs,
                bias_scores=surpluses,
            )
            new_cents_by_uid = {item.user_id: to_cents(item.amount) for item in recalculated}
            accumulate_rounding_surplus(
                surpluses,
                total_cents,
                [(uid, new_cents_by_uid[uid]) for _, uid, _ in participants],
            )

            for split_id, uid, old_cents in participants:
                new_cents = new_cents_by_uid[uid]
                if new_cents != old_cents:
                    new_amount = (Decimal(new_cents) / Decimal(100)).quantize(Decimal("0.01"))
                    bind.execute(
                        sa.update(splits_t)
                        .where(splits_t.c.id == split_id)
                        .values(amount=new_amount)
                    )


def upgrade() -> None:
    bind = op.get_bind()
    _rebalance_group_equal_splits(bind)


def downgrade() -> None:
    # Data rebalance migration intentionally leaves historical schema intact.
    pass
