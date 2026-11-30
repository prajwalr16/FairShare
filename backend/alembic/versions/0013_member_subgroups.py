"""Create optional member subgroups (families) and settlement batch metadata.

Revision ID: 0013_member_subgroups
Revises: 0012_trip_checklists
"""
from __future__ import annotations

from alembic import op
import sqlalchemy as sa

revision = "0013_member_subgroups"
down_revision = "0012_trip_checklists"
branch_labels = None
depends_on = None


def _table_exists(bind, table_name: str) -> bool:
    insp = sa.inspect(bind)
    return table_name in insp.get_table_names()


def _column_exists(bind, table_name: str, column_name: str) -> bool:
    insp = sa.inspect(bind)
    cols = [col["name"] for col in insp.get_columns(table_name)]
    return column_name in cols


def _index_exists(bind, table_name: str, index_name: str) -> bool:
    insp = sa.inspect(bind)
    return any(idx.get("name") == index_name for idx in insp.get_indexes(table_name))


def upgrade() -> None:
    bind = op.get_bind()

    if not _table_exists(bind, "group_families"):
        op.create_table(
            "group_families",
            sa.Column("id", sa.Uuid(), primary_key=True),
            sa.Column("group_id", sa.Uuid(), sa.ForeignKey("groups.id", ondelete="CASCADE"), nullable=False, index=True),
            sa.Column("name", sa.String(length=80), nullable=False),
            sa.Column("head_user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
            sa.Column("created_by", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        )

    if not _table_exists(bind, "group_family_members"):
        op.create_table(
            "group_family_members",
            sa.Column("id", sa.Uuid(), primary_key=True),
            sa.Column("family_id", sa.Uuid(), sa.ForeignKey("group_families.id", ondelete="CASCADE"), nullable=False, index=True),
            sa.Column("group_id", sa.Uuid(), sa.ForeignKey("groups.id", ondelete="CASCADE"), nullable=False, index=True),
            sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.UniqueConstraint("group_id", "user_id", name="uq_group_family_members_group_user"),
        )

    if not _column_exists(bind, "settlements", "settlement_batch_id"):
        op.add_column("settlements", sa.Column("settlement_batch_id", sa.Uuid(), nullable=True))
    if not _index_exists(bind, "settlements", "ix_settlements_settlement_batch_id"):
        op.create_index("ix_settlements_settlement_batch_id", "settlements", ["settlement_batch_id"])

    if not _column_exists(bind, "settlements", "paid_by_user_id"):
        op.add_column(
            "settlements",
            sa.Column("paid_by_user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        )
    if not _column_exists(bind, "settlements", "family_from_name"):
        op.add_column("settlements", sa.Column("family_from_name", sa.String(length=80), nullable=True))
    if not _column_exists(bind, "settlements", "family_to_name"):
        op.add_column("settlements", sa.Column("family_to_name", sa.String(length=80), nullable=True))


def downgrade() -> None:
    bind = op.get_bind()

    if _column_exists(bind, "settlements", "family_to_name"):
        op.drop_column("settlements", "family_to_name")
    if _column_exists(bind, "settlements", "family_from_name"):
        op.drop_column("settlements", "family_from_name")
    if _column_exists(bind, "settlements", "paid_by_user_id"):
        op.drop_column("settlements", "paid_by_user_id")
    if _index_exists(bind, "settlements", "ix_settlements_settlement_batch_id"):
        op.drop_index("ix_settlements_settlement_batch_id", table_name="settlements")
    if _column_exists(bind, "settlements", "settlement_batch_id"):
        op.drop_column("settlements", "settlement_batch_id")

    if _table_exists(bind, "group_family_members"):
        op.drop_table("group_family_members")
    if _table_exists(bind, "group_families"):
        op.drop_table("group_families")
