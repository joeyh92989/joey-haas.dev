"""closet saved trips

Revision ID: 0046
Revises: 0045
Create Date: 2026-12-14

Additive (#846, docs/planning/2026-12-14-closet-saved-trips-design.md, D2).
CREATE TABLE and CREATE INDEX only: `closet_trips` holds a saved trip, its
per-day inputs (`days`), the optional laundry interval, the generated `plan`,
the owner's `swaps` and the packing list's `checked` items. No foreign keys:
a trip refers to garments by id inside its JSON, so a garment delete never
touches it. Nothing existing is altered, so code before this revision boots
against it.

Downgrade drops `closet_trips` (and its index) and nothing else.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0046"
down_revision: str | None = "0045"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "closet_trips",
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("name", sa.String(length=80), nullable=False),
        sa.Column("starts_on", sa.Date(), nullable=False),
        sa.Column("ends_on", sa.Date(), nullable=False),
        sa.Column("days", postgresql.JSONB(), nullable=False),
        sa.Column("laundry_every", sa.Integer(), nullable=True),
        sa.Column("plan", postgresql.JSONB(), nullable=True),
        sa.Column(
            "swaps",
            postgresql.JSONB(),
            server_default=sa.text("'{}'::jsonb"),
            nullable=False,
        ),
        sa.Column(
            "checked",
            postgresql.JSONB(),
            server_default=sa.text("'[]'::jsonb"),
            nullable=False,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.CheckConstraint(
            "ends_on >= starts_on", name="ck_closet_trips_dates_ordered"
        ),
        sa.CheckConstraint(
            "laundry_every IS NULL OR laundry_every >= 1",
            name="ck_closet_trips_laundry_every_positive",
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_closet_trips_starts_on", "closet_trips", ["starts_on"])


def downgrade() -> None:
    op.drop_index("ix_closet_trips_starts_on", "closet_trips")
    op.drop_table("closet_trips")
