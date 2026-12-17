"""garment cutouts

Revision ID: 0048
Revises: 0047
Create Date: 2026-12-17

Additive (#850, docs/planning/2026-12-17-cutout-storage-design.md). Two
ADD COLUMNs on `garment_images` plus a check constraint: `cutout` (the
background-free WebP, NULL until one is made) and `cutout_state` (`none`,
`ready`, `rejected` or `off`, default `none`). No backfill UPDATE and no
existing data is touched, so code before this revision boots against it:
every existing photo reads as "no cutout".

Downgrade drops the check, then both columns.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0048"
down_revision: str | None = "0047"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "garment_images",
        sa.Column("cutout", sa.LargeBinary(), nullable=True),
    )
    op.add_column(
        "garment_images",
        sa.Column(
            "cutout_state",
            sa.String(length=16),
            server_default="none",
            nullable=False,
        ),
    )
    op.create_check_constraint(
        "ck_garment_images_cutout_state",
        "garment_images",
        "cutout_state IN ('none', 'ready', 'rejected', 'off')",
    )


def downgrade() -> None:
    op.drop_constraint("ck_garment_images_cutout_state", "garment_images", "check")
    op.drop_column("garment_images", "cutout_state")
    op.drop_column("garment_images", "cutout")
