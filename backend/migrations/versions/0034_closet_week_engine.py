"""closet week engine: plan state and per-date overrides

Revision ID: 0034
Revises: 0033
Create Date: 2026-11-29

Additive (#557; docs/planning/2026-11-29-closet-week-engine-design.md).
`outfit_plans.state` (new enum type `outfit_plan_state`: projected, pinned,
worn) is NOT NULL with server default `projected`, so existing rows read
`projected` and code before this revision, which never writes it, still
inserts. `closet_day_overrides` is a new empty table: one row per date, NULL
in a field meaning "use the weekly pattern". Nothing existing is renamed or
dropped.

Downgrade drops the table, the column and the type.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0034"
down_revision: str | None = "0033"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# create_type=False: created and dropped explicitly below, as in 0014.
outfit_plan_state = postgresql.ENUM(
    "projected",
    "pinned",
    "worn",
    name="outfit_plan_state",
    create_type=False,
)


def upgrade() -> None:
    outfit_plan_state.create(op.get_bind(), checkfirst=True)
    op.add_column(
        "outfit_plans",
        sa.Column(
            "state",
            outfit_plan_state,
            nullable=False,
            server_default="projected",
        ),
    )
    op.create_table(
        "closet_day_overrides",
        sa.Column("day", sa.Date(), primary_key=True),
        sa.Column("occasion", sa.String(20), nullable=True),
        sa.Column("bike", sa.Boolean(), nullable=True),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
    )


def downgrade() -> None:
    op.drop_table("closet_day_overrides")
    op.drop_column("outfit_plans", "state")
    outfit_plan_state.drop(op.get_bind(), checkfirst=True)
