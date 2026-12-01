"""Add group budget, expense notes, and expanded universal expense categories."""

from alembic import op
import sqlalchemy as sa


revision = "0016_budget_notes_categories"
down_revision = "0015_lockdown_postgrest"
branch_labels = None
depends_on = None

_OLD_CATEGORIES = (
    "'Food', 'Fuel', 'Stay', 'Transport', 'Activities', 'Shopping', 'Bills', 'Other'"
)
_NEW_CATEGORIES = (
    "'Food', 'Fuel', 'Stay', 'Transport', 'Activities', 'Shopping', "
    "'Bills', 'Groceries', 'Utilities', 'Supplies', 'Tickets', 'Other'"
)


def upgrade() -> None:
    bind = op.get_bind()
    is_pg = bind.dialect.name == "postgresql"
    schema = "public" if is_pg else None

    inspector = sa.inspect(bind)
    group_cols = {col["name"] for col in inspector.get_columns("groups", schema=schema)}
    if "budget" not in group_cols:
        op.add_column(
            "groups",
            sa.Column("budget", sa.Numeric(precision=12, scale=2), nullable=True),
            schema=schema,
        )

    # Backfill existing trip budgets onto their parent group so Trip and
    # Group Overview always reflect the same budget target.
    if is_pg:
        op.execute(
            """
            UPDATE public.groups AS g
            SET budget = t.budget
            FROM public.trips AS t
            WHERE t.group_id = g.id
              AND t.budget IS NOT NULL
              AND g.budget IS NULL
            """
        )
    else:
        op.execute(
            """
            UPDATE groups
            SET budget = (
                SELECT t.budget FROM trips t WHERE t.group_id = groups.id
            )
            WHERE budget IS NULL
              AND EXISTS (
                SELECT 1 FROM trips t WHERE t.group_id = groups.id AND t.budget IS NOT NULL
              )
            """
        )

    expense_cols = {col["name"] for col in inspector.get_columns("expenses", schema=schema)}
    if "notes" not in expense_cols:
        op.add_column(
            "expenses",
            sa.Column("notes", sa.Text(), nullable=True),
            schema=schema,
        )

    if is_pg:
        op.drop_constraint("ck_expenses_category", "expenses", schema="public", type_="check")
        op.create_check_constraint(
            "ck_expenses_category",
            "expenses",
            f"category IN ({_NEW_CATEGORIES})",
            schema="public",
        )


def downgrade() -> None:
    bind = op.get_bind()
    is_pg = bind.dialect.name == "postgresql"
    schema = "public" if is_pg else None

    if is_pg:
        op.drop_constraint("ck_expenses_category", "expenses", schema="public", type_="check")
        op.execute(
            """
            UPDATE public.expenses
            SET category = 'Other'
            WHERE category IN ('Groceries', 'Utilities', 'Supplies', 'Tickets')
            """
        )
        op.create_check_constraint(
            "ck_expenses_category",
            "expenses",
            f"category IN ({_OLD_CATEGORIES})",
            schema="public",
        )

    inspector = sa.inspect(bind)
    expense_cols = {col["name"] for col in inspector.get_columns("expenses", schema=schema)}
    if "notes" in expense_cols:
        op.drop_column("expenses", "notes", schema=schema)

    group_cols = {col["name"] for col in inspector.get_columns("groups", schema=schema)}
    if "budget" in group_cols:
        op.drop_column("groups", "budget", schema=schema)
