"""watch log: watch_titles and watches

Revision ID: 0045
Revises: 0044
Create Date: 2026-12-14

Additive (#1061, docs/planning/2026-12-14-watch-log-tables-plan.md, spike #934).
`watch_titles` is a film or show by TMDB id, optionally linked to a disc item
(`item_id`, unique, SET NULL on delete); `watches` is one row per sitting, with
at most one stopped watch per title (`ux_watches_one_open`) and an optional
link to the disc's playthrough (SET NULL, so deleting a disc keeps its
watches). CREATE TABLE and CREATE INDEX only:
nothing existing is renamed, dropped or rewritten, so code before this
revision boots against it.

Downgrade drops both tables and nothing else.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0045"
down_revision: str | None = "0044"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "watch_titles",
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("media_type", sa.String(length=5), nullable=False),
        sa.Column("tmdb_id", sa.Integer(), nullable=False),
        sa.Column("item_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column("title", sa.Text(), nullable=False),
        sa.Column("year", sa.SmallInteger(), nullable=True),
        sa.Column("poster_url", sa.Text(), nullable=True),
        sa.Column(
            "snapshot",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default=sa.text("'{}'::jsonb"),
            nullable=False,
        ),
        sa.Column("rating", sa.SmallInteger(), nullable=True),
        sa.Column(
            "seen_before", sa.Boolean(), server_default=sa.text("false"), nullable=False
        ),
        sa.Column("state", sa.String(length=10), nullable=True),
        sa.Column(
            "is_public", sa.Boolean(), server_default=sa.text("true"), nullable=False
        ),
        sa.Column("snapshot_fetched_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.CheckConstraint(
            "media_type IN ('movie', 'tv')", name="watch_titles_media_type"
        ),
        sa.CheckConstraint(
            "state IS NULL OR state IN ('watching', 'finished', 'dropped')",
            name="watch_titles_state",
        ),
        sa.CheckConstraint(
            "rating IS NULL OR (rating >= 1 AND rating <= 10)",
            name="watch_titles_rating_range",
        ),
        sa.ForeignKeyConstraint(["item_id"], ["items.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("item_id"),
        sa.UniqueConstraint("media_type", "tmdb_id", name="ux_watch_titles_tmdb"),
    )
    op.create_table(
        "watches",
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("title_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("watched_on", sa.Date(), nullable=False),
        sa.Column("where_watched", sa.String(length=12), nullable=True),
        sa.Column("minutes_in", sa.Integer(), nullable=True),
        sa.Column("season", sa.SmallInteger(), nullable=True),
        sa.Column("episode", sa.SmallInteger(), nullable=True),
        sa.Column("note", sa.Text(), nullable=True),
        sa.Column("playthrough_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.CheckConstraint(
            "where_watched IS NULL OR where_watched IN "
            "('disc', 'prime', 'hbo_max', 'disney_plus', 'other')",
            name="watches_where_watched",
        ),
        sa.CheckConstraint(
            "minutes_in IS NULL OR minutes_in > 0",
            name="watches_minutes_in_positive",
        ),
        sa.ForeignKeyConstraint(["title_id"], ["watch_titles.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(
            ["playthrough_id"], ["playthroughs.id"], ondelete="SET NULL"
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("playthrough_id"),
    )
    op.create_index(
        "ux_watches_one_open",
        "watches",
        ["title_id"],
        unique=True,
        postgresql_where=sa.text("minutes_in IS NOT NULL"),
    )
    op.create_index(
        "ix_watches_title_watched_on", "watches", ["title_id", "watched_on"]
    )


def downgrade() -> None:
    op.drop_index("ix_watches_title_watched_on", "watches")
    op.drop_index("ux_watches_one_open", "watches")
    op.drop_table("watches")
    op.drop_table("watch_titles")
