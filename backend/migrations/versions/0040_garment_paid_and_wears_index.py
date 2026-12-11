"""closet insights: garments.paid and an index on wears(worn_on)

Revision ID: 0040
Revises: 0039
Create Date: 2026-12-11

Additive (#838; docs/planning/2026-12-10-closet-insights-design.md, D1, D2).
`garments.paid` is a nullable Numeric(8,2): the price the owner paid, NULL for
"not recorded", so existing rows are neither rewritten nor backfilled. The
effective price of a piece is `paid`, else its product's price. `ix_wears_worn_on`
is a plain btree for the insights queries that read wears by day; on this table
size a non-concurrent build inside Alembic's transaction is fine. Code before
this revision never reads or writes the column.

Downgrade drops the index and the column.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0040"
down_revision: str | None = "0039"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("garments", sa.Column("paid", sa.Numeric(8, 2), nullable=True))
    op.create_index("ix_wears_worn_on", "wears", ["worn_on"])


def downgrade() -> None:
    op.drop_index("ix_wears_worn_on", table_name="wears")
    op.drop_column("garments", "paid")
