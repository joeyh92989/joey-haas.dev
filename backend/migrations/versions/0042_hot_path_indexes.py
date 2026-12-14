"""additive indexes for hot filters, joins and cascade foreign keys

Revision ID: 0042
Revises: 0041
Create Date: 2026-12-13

Additive (#981): CREATE INDEX only, nothing dropped, renamed or rewritten, so
code before this revision boots against it. Plain (non-concurrent) builds
inside Alembic's transaction, as 0040 does: every table here is small, and the
repo has no autocommit-index pattern. Each index names the query it serves in
`models.py`.

Downgrade drops exactly these indexes.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0042"
down_revision: str | None = "0041"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# (name, table, columns)
INDEXES = [
    ("ix_items_public_type", "items", ["is_public", "type"]),
    ("ix_shelf_list_entries_item", "shelf_list_entries", ["item_id"]),
    ("ix_intake_entries_photo", "intake_entries", ["photo_id"]),
    ("ix_intake_entries_garment", "intake_entries", ["garment_id"]),
    ("ix_catalogue_matches_decided_by", "catalogue_matches", ["decided_by"]),
    ("ix_catalogue_matches_igdb", "catalogue_matches", ["igdb_id"]),
    (
        "ix_physical_editions_title_platform",
        "physical_editions",
        ["title_normalized", "platform_id"],
    ),
    (
        "ix_store_listings_title_platform",
        "store_listings",
        ["title_normalized", "platform_id"],
    ),
    ("ix_outfit_garments_garment", "outfit_garments", ["garment_id"]),
    ("ix_wears_outfit", "wears", ["outfit_id"]),
    (
        "ix_outfit_plans_state_queue_day",
        "outfit_plans",
        ["state", "queue_state", "day"],
    ),
]


def upgrade() -> None:
    for name, table, columns in INDEXES:
        op.create_index(name, table, columns)
    op.create_index(
        "ix_items_following",
        "items",
        ["following"],
        postgresql_where=sa.text("following IS TRUE"),
    )


def downgrade() -> None:
    op.drop_index("ix_items_following", table_name="items")
    for name, table, _columns in reversed(INDEXES):
        op.drop_index(name, table_name=table)
