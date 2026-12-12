"""public submissions

Revision ID: 0041
Revises: 0040
Create Date: 2026-12-11

Additive (docs/planning/2026-12-11-recommend-a-game-design.md, #870).
`public_submissions` holds a visitor's game or comic suggestion or guestbook
note until it is moderated. `kind` and `status` are new enum types
(`submission_kind`, `submission_status`); `request_id` is unique so a retried
submit stores one row. Nothing existing is renamed or dropped, so code before
this revision boots against it.

Downgrade drops the table and both enum types.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0041"
down_revision: str | None = "0040"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# create_type=False: created and dropped explicitly below, as in 0034.
submission_kind = postgresql.ENUM(
    "game", "comic", "guestbook", name="submission_kind", create_type=False
)
submission_status = postgresql.ENUM(
    "pending", "approved", "rejected", name="submission_status", create_type=False
)


def upgrade() -> None:
    submission_kind.create(op.get_bind(), checkfirst=True)
    submission_status.create(op.get_bind(), checkfirst=True)
    op.create_table(
        "public_submissions",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("kind", submission_kind, nullable=False),
        sa.Column("title", sa.String(length=120), nullable=False),
        sa.Column("by_name", sa.String(length=60), nullable=True),
        sa.Column("message", sa.String(length=500), nullable=True),
        sa.Column(
            "status", submission_status, server_default="pending", nullable=False
        ),
        sa.Column("ip_hash", sa.String(length=32), nullable=False),
        sa.Column("request_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column("decided_at", sa.DateTime(timezone=True), nullable=True),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("request_id"),
    )
    op.create_index(
        "ix_public_submissions_status_created",
        "public_submissions",
        ["status", "created_at"],
    )


def downgrade() -> None:
    op.drop_index("ix_public_submissions_status_created", "public_submissions")
    op.drop_table("public_submissions")
    submission_status.drop(op.get_bind(), checkfirst=True)
    submission_kind.drop(op.get_bind(), checkfirst=True)
