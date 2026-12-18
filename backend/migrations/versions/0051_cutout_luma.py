"""garment cutout luma

Revision ID: 0051
Revises: 0050
Create Date: 2026-12-18

Additive (#1253, docs/planning/2026-12-18-cutout-followups-design.md). One
ADD COLUMN on `garment_images`: `cutout_luma`, the mean luma (0..1) of the
cutout's opaque pixels, NULL until the API computes it. No data statement:
existing cutouts are filled by the nightly cutouts summary route, so code
before this revision boots against it (every row reads "luma unknown").

Downgrade drops the column; the luma is derived from `cutout`, so nothing
is lost that the next summary call cannot recompute.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0051"
down_revision: str | None = "0050"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "garment_images",
        sa.Column("cutout_luma", sa.REAL(), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("garment_images", "cutout_luma")
