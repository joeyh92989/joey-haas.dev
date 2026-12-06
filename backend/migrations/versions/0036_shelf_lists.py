"""shelf lists and the take

Revision ID: 0036
Revises: 0035
Create Date: 2026-12-06

Additive (docs/planning/2026-12-06-shelf-cards-parity-design.md, C1).
`shelf_lists` holds a titled, ranked list (slug unique, private until
`is_public`); `shelf_list_entries` holds its items by (list_id, item_id) with
a unique `position` per list and an optional note of at most 200 characters,
and goes with the list or the item (ON DELETE CASCADE). `items.take` is a
nullable varchar(200). Nothing existing is renamed or dropped, so code before
this revision boots against it.

Downgrade drops the entries, the lists and the column.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0036"
down_revision: str | None = "0035"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("items", sa.Column("take", sa.String(length=200), nullable=True))
    op.create_table(
        "shelf_lists",
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("slug", sa.Text(), nullable=False),
        sa.Column("title", sa.String(length=200), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("is_public", sa.Boolean(), server_default="false", nullable=False),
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
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("slug"),
    )
    op.create_table(
        "shelf_list_entries",
        sa.Column("list_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("item_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("note", sa.String(length=200), nullable=True),
        sa.ForeignKeyConstraint(["list_id"], ["shelf_lists.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["item_id"], ["items.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("list_id", "item_id"),
        sa.UniqueConstraint("list_id", "position", name="shelf_list_entries_position"),
    )


def downgrade() -> None:
    op.drop_table("shelf_list_entries")
    op.drop_table("shelf_lists")
    op.drop_column("items", "take")
