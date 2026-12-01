"""Revoke PostgREST client access and enable RLS on tables added after migration 0004.

Revision ID: 0015_lockdown_postgrest
Revises: 0014_rebalance_equal_splits
"""
from __future__ import annotations

from alembic import op

revision = "0015_lockdown_postgrest"
down_revision = "0014_rebalance_equal_splits"
branch_labels = None
depends_on = None

LOCKDOWN_TABLES = (
    "push_tokens",
    "trip_checklists",
    "trip_checklist_user_status",
    "group_families",
    "group_family_members",
)


def upgrade() -> None:
    for table in LOCKDOWN_TABLES:
        op.execute(
            f"""
            DO $$
            BEGIN
                IF to_regclass('public.{table}') IS NOT NULL THEN
                    ALTER TABLE public.{table} ENABLE ROW LEVEL SECURITY;
                    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
                        REVOKE ALL ON public.{table} FROM anon;
                    END IF;
                    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
                        REVOKE ALL ON public.{table} FROM authenticated;
                    END IF;
                END IF;
            END $$;
            """
        )


def downgrade() -> None:
    # Privilege lockdown is intentionally not reversed automatically.
    pass
