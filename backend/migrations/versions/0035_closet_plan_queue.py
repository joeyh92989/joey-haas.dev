"""closet plan queue: queue state on plans, plan budget on the profile

Revision ID: 0035
Revises: 0034
Create Date: 2026-11-29

Additive (#558; docs/planning/2026-11-29-closet-week-engine-design.md).
`outfit_plans.queue_state` (new enum type `outfit_plan_queue`: none, waiting,
running, failed) is NOT NULL with server default `none`, so existing rows
read `none` and code before this revision, which never writes it, still
inserts. `queue_attempts` is a NOT NULL SmallInteger default 0 and
`queue_note` a nullable Text. `closet_profile.plan_budget` is a NOT NULL
SmallInteger default 4: the model calls the plan queue may spend per run.
Nothing existing is renamed or dropped.

Downgrade drops the three plan columns, the profile column and the type.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0035"
down_revision: str | None = "0034"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# create_type=False: created and dropped explicitly below, as in 0034.
outfit_plan_queue = postgresql.ENUM(
    "none",
    "waiting",
    "running",
    "failed",
    name="outfit_plan_queue",
    create_type=False,
)


def upgrade() -> None:
    outfit_plan_queue.create(op.get_bind(), checkfirst=True)
    op.add_column(
        "outfit_plans",
        sa.Column(
            "queue_state",
            outfit_plan_queue,
            nullable=False,
            server_default="none",
        ),
    )
    op.add_column(
        "outfit_plans",
        sa.Column(
            "queue_attempts",
            sa.SmallInteger(),
            nullable=False,
            server_default="0",
        ),
    )
    op.add_column("outfit_plans", sa.Column("queue_note", sa.Text(), nullable=True))
    op.add_column(
        "closet_profile",
        sa.Column(
            "plan_budget",
            sa.SmallInteger(),
            nullable=False,
            server_default="4",
        ),
    )


def downgrade() -> None:
    op.drop_column("closet_profile", "plan_budget")
    op.drop_column("outfit_plans", "queue_note")
    op.drop_column("outfit_plans", "queue_attempts")
    op.drop_column("outfit_plans", "queue_state")
    outfit_plan_queue.drop(op.get_bind(), checkfirst=True)
