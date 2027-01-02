"""garment sold price

Revision ID: 0053
Revises: 0052
Create Date: 2026-12-31

Additive (#1343, docs/planning/2026-12-31-sold-price-design.md). One ADD
COLUMN on `garment_decisions`: `sold_price`, what a sale brought back, NULL
when unknown, with a check that only a `sold` row has one and that it is above
zero. No data statement: existing rows read NULL and satisfy the check. Code
from before this revision ignores the column.

Downgrade drops the check and the column; any recorded prices are lost.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0053"
down_revision: str | None = "0052"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "garment_decisions", sa.Column("sold_price", sa.Numeric(8, 2), nullable=True)
    )
    op.create_check_constraint(
        "garment_decisions_sold_price",
        "garment_decisions",
        "sold_price IS NULL OR (outcome = 'sold' AND sold_price > 0)",
    )


def downgrade() -> None:
    op.drop_constraint(
        "garment_decisions_sold_price", "garment_decisions", type_="check"
    )
    op.drop_column("garment_decisions", "sold_price")
