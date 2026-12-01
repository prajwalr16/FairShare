"""Rebalance partial-settled Equal splits fairly and add persistent expense activity audit log."""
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

revision = "0017_rebalance_and_activity"
down_revision = "0016_budget_notes_categories"
branch_labels = None
depends_on = None


def _rebalance_partially_settled_groups(bind) -> None:
    """Fairly rebalance unsettled participants in Equal expenses while locking settled-to-zero users."""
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

            locked = [p for p in participants if p[1] in settled_zero_users]
            unsettled = [p for p in participants if p[1] not in settled_zero_users]
            locked_cents = sum(p[2] for p in locked)
            remaining_cents = total_cents - locked_cents

            if not unsettled or remaining_cents <= 0:
                accumulate_rounding_surplus(
                    surpluses,
                    total_cents,
                    [(uid, old_cents) for _, uid, old_cents in participants],
                )
                continue

            inputs = [SplitInput(uid, Decimal("1")) for _, uid, _ in unsettled]
            recalculated = calculate_splits(
                "Equal",
                Decimal(remaining_cents) / Decimal(100),
                inputs,
                bias_scores=surpluses,
            )
            new_cents_by_uid = {item.user_id: to_cents(item.amount) for item in recalculated}
            accumulate_rounding_surplus(
                surpluses,
                remaining_cents,
                [(uid, new_cents_by_uid[uid]) for _, uid, _ in unsettled],
            )

            for split_id, uid, old_cents in unsettled:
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
    is_pg = bind.dialect.name == "postgresql"
    schema = "public" if is_pg else None

    inspector = sa.inspect(bind)
    existing_tables = set(inspector.get_table_names(schema=schema))
    if "expense_activities" not in existing_tables:
        groups_ref = "public.groups.id" if is_pg else "groups.id"
        users_ref = "public.users.id" if is_pg else "users.id"
        op.create_table(
            "expense_activities",
            sa.Column("id", sa.Uuid(), nullable=False),
            sa.Column("group_id", sa.Uuid(), sa.ForeignKey(groups_ref, ondelete="CASCADE"), nullable=False),
            sa.Column("expense_id", sa.Uuid(), nullable=True),
            sa.Column("action", sa.String(length=20), nullable=False),
            sa.Column("actor_user_id", sa.Uuid(), sa.ForeignKey(users_ref, ondelete="SET NULL"), nullable=True),
            sa.Column("actor_name", sa.String(length=120), nullable=False, server_default="Member"),
            sa.Column("title", sa.String(length=120), nullable=False),
            sa.Column("amount", sa.Numeric(precision=14, scale=2), nullable=False),
            sa.Column("previous_amount", sa.Numeric(precision=14, scale=2), nullable=True),
            sa.Column("previous_title", sa.String(length=120), nullable=True),
            sa.Column("category", sa.String(length=30), nullable=False, server_default="Other"),
            sa.Column("details", sa.Text(), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.PrimaryKeyConstraint("id"),
            sa.CheckConstraint("action IN ('created', 'edited', 'deleted')", name="ck_expense_activities_action"),
            sa.CheckConstraint("amount > 0", name="ck_expense_activities_amount_positive"),
            schema=schema,
        )
        op.create_index(
            "ix_expense_activities_group_created",
            "expense_activities",
            ["group_id", "created_at"],
            schema=schema,
        )
        op.create_index(
            "ix_expense_activities_expense_id",
            "expense_activities",
            ["expense_id"],
            schema=schema,
        )

    if is_pg:
        op.execute(
            """
            DO $$
            BEGIN
                IF to_regclass('public.expense_activities') IS NOT NULL THEN
                    ALTER TABLE public.expense_activities ENABLE ROW LEVEL SECURITY;
                    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
                        REVOKE ALL ON public.expense_activities FROM anon;
                    END IF;
                    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
                        REVOKE ALL ON public.expense_activities FROM authenticated;
                    END IF;
                END IF;
            END $$;
            """
        )

    _rebalance_partially_settled_groups(bind)


def downgrade() -> None:
    bind = op.get_bind()
    is_pg = bind.dialect.name == "postgresql"
    schema = "public" if is_pg else None

    inspector = sa.inspect(bind)
    existing_tables = set(inspector.get_table_names(schema=schema))
    if "expense_activities" in existing_tables:
        op.drop_index("ix_expense_activities_expense_id", table_name="expense_activities", schema=schema)
        op.drop_index("ix_expense_activities_group_created", table_name="expense_activities", schema=schema)
        op.drop_table("expense_activities", schema=schema)
