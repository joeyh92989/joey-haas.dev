"""watch queue slots

Revision ID: 0050
Revises: 0049
Create Date: 2026-12-17

Additive (#1069, docs/planning/2026-12-17-watching-queue-build-design.md, spike
#934). `watch_queue_slots` holds this week's Watching queue, rebuilt weekly by
the queue job: one row per entry, three 60-minute slots in all. CREATE TABLE
only: nothing existing is renamed, dropped or rewritten, so code before this
revision boots against it. `title_id` is a nullable FK to `watch_titles`
(ON DELETE SET NULL), so deleting a log title never deletes a queue row.

Downgrade drops the table and nothing else.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0050"
down_revision: str | None = "0049"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "watch_queue_slots",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("position", sa.SmallInteger(), nullable=False),
        sa.Column("kind", sa.String(length=5), nullable=False),
        sa.Column("media_type", sa.String(length=5), nullable=False),
        sa.Column("tmdb_id", sa.Integer(), nullable=False),
        sa.Column("title_id", sa.UUID(), nullable=True),
        sa.Column("slots_used", sa.SmallInteger(), nullable=False),
        sa.Column("season", sa.SmallInteger(), nullable=True),
        sa.Column("episode", sa.SmallInteger(), nullable=True),
        sa.Column("episodes", sa.SmallInteger(), nullable=True),
        sa.Column("minutes", sa.Integer(), nullable=True),
        sa.Column("score", sa.Float(), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column(
            "services",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default=sa.text("'[]'::jsonb"),
            nullable=False,
        ),
        sa.Column(
            "snapshot",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default=sa.text("'{}'::jsonb"),
            nullable=False,
        ),
        sa.Column("status", sa.String(length=7), server_default="open", nullable=False),
        sa.Column(
            "built_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.CheckConstraint("kind IN ('carry', 'new')", name="watch_queue_slots_kind"),
        sa.CheckConstraint(
            "media_type IN ('movie', 'tv')", name="watch_queue_slots_media_type"
        ),
        sa.CheckConstraint(
            "slots_used >= 1 AND slots_used <= 3", name="watch_queue_slots_used"
        ),
        sa.CheckConstraint(
            "status IN ('open', 'watched', 'stopped', 'swapped', 'skipped')",
            name="watch_queue_slots_status",
        ),
        sa.ForeignKeyConstraint(["title_id"], ["watch_titles.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )


def downgrade() -> None:
    op.drop_table("watch_queue_slots")
