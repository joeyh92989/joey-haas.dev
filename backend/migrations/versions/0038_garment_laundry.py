"""garment laundry: hamper timestamp and last wash date

Revision ID: 0038
Revises: 0037
Create Date: 2026-12-11

Additive (#829; docs/planning/2026-12-10-closet-laundry-design.md, D1).
`garments.in_hamper_since` (timestamptz, NULL means clean) and
`garments.last_washed_on` (date) are both nullable with no default, so
existing rows read clean and code before this revision, which never writes
them, still inserts. Nothing existing is renamed or dropped.

Downgrade drops both columns.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0038"
down_revision: str | None = "0037"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "garments",
        sa.Column("in_hamper_since", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column("garments", sa.Column("last_washed_on", sa.Date(), nullable=True))


def downgrade() -> None:
    op.drop_column("garments", "last_washed_on")
    op.drop_column("garments", "in_hamper_since")
