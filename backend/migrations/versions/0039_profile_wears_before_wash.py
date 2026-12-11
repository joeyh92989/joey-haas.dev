"""closet profile: wears before wash, by category

Revision ID: 0039
Revises: 0038
Create Date: 2026-12-11

Additive (#832; docs/planning/2026-12-10-closet-laundry-design.md, D5).
`closet_profile.wears_before_wash` is JSONB keyed by garment category, NOT NULL
with a server default of `'{}'`, so the existing row reads "no threshold for
any category" and nothing is rewritten or backfilled. Whether a piece is dirty
is derived at read time from the wears and this column, never stored. Code
before this revision never reads or writes the column.

Downgrade drops the column.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0039"
down_revision: str | None = "0038"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "closet_profile",
        sa.Column(
            "wears_before_wash",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default=sa.text("'{}'::jsonb"),
            nullable=False,
        ),
    )


def downgrade() -> None:
    op.drop_column("closet_profile", "wears_before_wash")
