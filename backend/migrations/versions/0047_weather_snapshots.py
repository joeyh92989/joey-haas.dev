"""forecast snapshots

Revision ID: 0047
Revises: 0046
Create Date: 2026-12-17

Additive (#826, docs/planning/2026-12-17-forecast-history-design.md).
CREATE TABLE and CREATE INDEX only: `weather_snapshots` holds one row per
successful forecast fetch, the whole hour list as JSON, so the re-plan
threshold can be replayed against what the forecast really said each night.
No foreign keys and nothing existing is altered, so code before this revision
boots against it.

Downgrade drops `weather_snapshots` (and its index) and nothing else.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0047"
down_revision: str | None = "0046"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "weather_snapshots",
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("gridpoint", sa.String(length=40), nullable=False),
        sa.Column(
            "fetched_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column("hours", postgresql.JSONB(), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_weather_snapshots_fetched_at", "weather_snapshots", ["fetched_at"]
    )


def downgrade() -> None:
    op.drop_index("ix_weather_snapshots_fetched_at", "weather_snapshots")
    op.drop_table("weather_snapshots")
