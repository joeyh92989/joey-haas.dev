"""closet plan day: the weekday the week starts on, on the profile

Revision ID: 0037
Revises: 0036
Create Date: 2026-12-10

Additive (#560; docs/planning/2026-12-10-closet-weekly-baseline-design.md).
`closet_profile.plan_day` is a NOT NULL SmallInteger with server default 6
(Sunday, as Python's `date.weekday()` counts: Monday is 0). It is the day
the Week page's week starts on and the weekly baseline runs. Existing rows
read 6, the day the code used before this revision, and code before it,
which never writes the column, still inserts. Nothing existing is renamed
or dropped.

Downgrade drops the column.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0037"
down_revision: str | None = "0036"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "closet_profile",
        sa.Column(
            "plan_day",
            sa.SmallInteger(),
            nullable=False,
            server_default="6",
        ),
    )


def downgrade() -> None:
    op.drop_column("closet_profile", "plan_day")
