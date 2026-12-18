"""streaming pool

Revision ID: 0049
Revises: 0048
Create Date: 2026-12-17

Additive (#1068, docs/planning/2026-12-17-watching-pool-design.md, spike #934).
`streaming_pool` holds the films and shows on Joey's streaming services, keyed
by `(media_type, tmdb_id)`, rebuilt weekly by the pool job. CREATE TABLE only:
nothing existing is renamed, dropped or rewritten, so code before this
revision boots against it.

Downgrade drops the table and nothing else.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0049"
down_revision: str | None = "0048"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "streaming_pool",
        sa.Column("media_type", sa.String(length=5), nullable=False),
        sa.Column("tmdb_id", sa.Integer(), nullable=False),
        sa.Column(
            "snapshot",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default=sa.text("'{}'::jsonb"),
            nullable=False,
        ),
        sa.Column(
            "services",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default=sa.text("'[]'::jsonb"),
            nullable=False,
        ),
        sa.Column(
            "last_seen_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column("detail_fetched_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint(
            "media_type IN ('movie', 'tv')", name="streaming_pool_media_type"
        ),
        sa.PrimaryKeyConstraint("media_type", "tmdb_id"),
    )


def downgrade() -> None:
    op.drop_table("streaming_pool")
