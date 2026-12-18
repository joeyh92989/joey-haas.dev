"""`models` stays the one place that holds the whole schema (#961).

Domain packages will move model classes into their own modules and re-export
them from `models.py`. Two things break silently when a re-export is lost or
`Base` stops being the shared one: a table drops out of `Base.metadata`
(autogenerate then proposes dropping it), and the `public_revision` DDL
listeners are registered on a different metadata object.
"""

from sqlalchemy import DDL, MetaData

import models

EXPECTED_TABLES = frozenset(
    {
        "catalogue_games",
        "catalogue_matches",
        "catalogue_runs",
        "closet_day_overrides",
        "closet_profile",
        "closet_settings",
        "closet_trips",
        "comic_issues",
        "comic_volume_collects",
        "comic_volumes",
        "daily_stats",
        "garment_decisions",
        "garment_feedback",
        "garment_images",
        "garment_products",
        "garments",
        "intake_entries",
        "intake_photos",
        "intake_settings",
        "intake_sittings",
        "items",
        "llm_usage",
        "look_garments",
        "looks",
        "outfit_garments",
        "outfit_plans",
        "outfits",
        "page_views",
        "physical_editions",
        "pick_events",
        "play_sessions",
        "playthroughs",
        "public_revision",
        "public_submissions",
        "recommendations",
        "shelf_list_entries",
        "shelf_lists",
        "store_listings",
        "streaming_pool",
        "watch_queue_slots",
        "watch_titles",
        "watches",
        "wears",
        "weather_hours",
        "weather_snapshots",
    }
)


def missing_tables(metadata: MetaData) -> set[str]:
    return set(EXPECTED_TABLES) - set(metadata.tables)


def ddl_statements(metadata: MetaData, event_name: str) -> list[str]:
    listeners = getattr(metadata.dispatch, event_name)
    return [fn.statement for fn in listeners if isinstance(fn, DDL)]


def test_the_facade_metadata_holds_every_table():
    assert set(models.Base.metadata.tables) == EXPECTED_TABLES
    assert missing_tables(models.Base.metadata) == set()


def test_an_empty_metadata_is_seen_as_missing_everything():
    assert missing_tables(MetaData()) == set(EXPECTED_TABLES)


def test_the_public_revision_listeners_are_registered_on_the_shared_base():
    created = ddl_statements(models.Base.metadata, "after_create")
    assert models.PUBLIC_REVISION_FUNCTION in created
    assert models.PUBLIC_REVISION_SEED in created
    for table in models.PUBLIC_REVISION_TABLES:
        row, truncate = models.public_revision_trigger_sql(table)
        assert row in created, table
        assert truncate in created, table
    dropped = ddl_statements(models.Base.metadata, "after_drop")
    assert "DROP FUNCTION IF EXISTS public_revision_bump()" in dropped


def test_an_empty_metadata_has_no_public_revision_listeners():
    assert ddl_statements(MetaData(), "after_create") == []
    assert ddl_statements(MetaData(), "after_drop") == []


def test_the_moved_names_are_the_same_objects_from_models_and_core():
    from core import db_base, model_types

    assert models.Base is db_base.Base
    for name in (
        "PhysicalFormat",
        "FormatSource",
        "ComicShelfFormat",
        "_enum_column",
        "_now_column",
        "_updated_column",
    ):
        assert getattr(models, name) is getattr(model_types, name), name
