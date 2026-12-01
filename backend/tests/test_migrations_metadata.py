import os
from pathlib import Path

import pytest
from alembic.config import Config
from alembic.script import ScriptDirectory


def test_single_alembic_head_and_ordered_migrations():
    root = Path(__file__).resolve().parents[1]
    config = Config(str(root / "alembic.ini"))
    config.set_main_option("script_location", str(root / "alembic"))
    scripts = ScriptDirectory.from_config(config)

    assert scripts.get_heads() == ["0017_rebalance_and_activity"]

    revisions = list(scripts.walk_revisions(base="base", head="heads"))
    assert {item.revision for item in revisions} >= {
        "0001_initial_schema",
        "0002_revoke_legacy_postgrest_api",
        "0003_categories_api_db",
        "0004_trip_journey_foundation",
        "0005_trip_day_number",
        "0006_cascade_trigger_delete",
        "0007_expense_locations",
        "0008_expense_date_and_updated_at",
        "0009_push_tokens",
        "0010_placeholder_members",
        "0011_expense_previous_amount",
        "0012_trip_checklists",
        "0013_member_subgroups",
        "0014_rebalance_equal_splits",
        "0015_lockdown_postgrest",
        "0016_budget_notes_categories",
        "0017_rebalance_and_activity",
    }

    # Keep the new migration attached to the existing linear chain.
    revision_map = {item.revision: item for item in revisions}
    assert revision_map["0007_expense_locations"].down_revision == "0006_cascade_trigger_delete"
    assert revision_map["0008_expense_date_and_updated_at"].down_revision == "0007_expense_locations"
    assert revision_map["0009_push_tokens"].down_revision == "0008_expense_date_and_updated_at"
    assert revision_map["0010_placeholder_members"].down_revision == "0009_push_tokens"
    assert revision_map["0011_expense_previous_amount"].down_revision == "0010_placeholder_members"
    assert revision_map["0012_trip_checklists"].down_revision == "0011_expense_previous_amount"
    assert revision_map["0013_member_subgroups"].down_revision == "0012_trip_checklists"
    assert revision_map["0014_rebalance_equal_splits"].down_revision == "0013_member_subgroups"
    assert revision_map["0015_lockdown_postgrest"].down_revision == "0014_rebalance_equal_splits"
    assert revision_map["0016_budget_notes_categories"].down_revision == "0015_lockdown_postgrest"
    assert revision_map["0017_rebalance_and_activity"].down_revision == "0016_budget_notes_categories"


def test_postgres_migration_smoke_marker():
    if os.getenv("FAIRSHARE_POSTGRES_MIGRATION_OK") != "1":
        pytest.skip("PostgreSQL migration smoke is executed by the CI postgres job.")
