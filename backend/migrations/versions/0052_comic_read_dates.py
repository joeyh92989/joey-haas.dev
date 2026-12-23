"""comic read dates

Revision ID: 0052
Revises: 0051
Create Date: 2026-12-23

Additive (#1301, docs/planning/2026-12-23-comic-read-dates-plan.md). One
ADD COLUMN each on `comic_issues` and `comic_volumes`: `read_on`, the day it
was read, NULL when unknown, with a check that only a read row has one. No
data statement: existing rows read NULL and satisfy the check. Code from before
this revision is safe only until a date is saved; see Rollback in that plan.

Downgrade drops the checks and the columns; any recorded dates are lost.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0052"
down_revision: str | None = "0051"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TABLES = ("comic_issues", "comic_volumes")


def upgrade() -> None:
    for table in TABLES:
        op.add_column(table, sa.Column("read_on", sa.Date(), nullable=True))
        op.create_check_constraint(f"{table}_read_on", table, "read OR read_on IS NULL")


def downgrade() -> None:
    for table in TABLES:
        op.drop_constraint(f"{table}_read_on", table, type_="check")
        op.drop_column(table, "read_on")
