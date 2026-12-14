"""closet saved looks

Revision ID: 0044
Revises: 0043
Create Date: 2026-12-14

Additive (docs/planning/2026-12-14-closet-looks-tables-plan.md, #835; design
docs/planning/2026-12-10-closet-looks-design.md, D1). CREATE TABLE only:
`looks` holds a saved outfit, `look_garments` its pieces by slot. Nothing
existing is altered, so code before this revision boots against it.

`look_garments.slot` reuses the existing `garment_category` enum
(create_type=False): this migration neither creates nor drops it. A hard
garment delete cascades, so a look loses that slot (D1).

Downgrade drops `look_garments`, then `looks`, and nothing else.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0044"
down_revision: str | None = "0043"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# The type exists since 0014; the same values, never created or dropped here.
garment_category = postgresql.ENUM(
    "outer",
    "mid",
    "top",
    "bottom",
    "shoes",
    "accessory",
    name="garment_category",
    create_type=False,
)


def upgrade() -> None:
    op.create_table(
        "looks",
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("name", sa.String(length=80), nullable=False),
        sa.Column("occasion", sa.String(length=20), nullable=True),
        sa.Column("bike", sa.Boolean(), server_default="false", nullable=False),
        sa.Column("note", sa.String(length=500), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column("last_applied_on", sa.Date(), nullable=True),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_table(
        "look_garments",
        sa.Column("look_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("slot", garment_category, nullable=False),
        sa.Column("garment_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.ForeignKeyConstraint(["look_id"], ["looks.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["garment_id"], ["garments.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("look_id", "slot"),
    )
    op.create_index("ix_look_garments_garment", "look_garments", ["garment_id"])


def downgrade() -> None:
    op.drop_index("ix_look_garments_garment", "look_garments")
    op.drop_table("look_garments")
    op.drop_table("looks")
