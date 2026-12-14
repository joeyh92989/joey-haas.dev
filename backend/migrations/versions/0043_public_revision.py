"""public_revision counter and its triggers

Revision ID: 0043
Revises: 0042
Create Date: 2026-12-13

Additive (#1008, docs/planning/2026-12-13-public-next-cache-spike.md): CREATE
TABLE, one seed INSERT, CREATE FUNCTION and CREATE TRIGGER only. Nothing existing
is dropped, renamed or rewritten, so code before this revision boots against it
(it keeps its own xmin fingerprint and ignores the counter).

`public_revision` holds one row, bumped by triggers on every table the public
next and pick-for-me bodies read. The row is seeded here, and the trigger
function upserts it, so the migration is correct on an empty database (a
rehearsal branch) and on production data alike. Writing the existing rows is not
needed: the counter only has to move from now on.

Downgrade drops the triggers, the function and the table, and nothing else.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0043"
down_revision: str | None = "0042"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# Kept in step with models.PUBLIC_REVISION_TABLES; a test compares the two.
TABLES = (
    "catalogue_runs",
    "comic_issues",
    "comic_volume_collects",
    "comic_volumes",
    "items",
    "play_sessions",
    "playthroughs",
    "recommendations",
)

FUNCTION = """
CREATE OR REPLACE FUNCTION public_revision_bump() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO public.public_revision (id, rev, bumped_txid)
    VALUES (1, 1, txid_current())
    ON CONFLICT (id) DO UPDATE
    SET rev = public_revision.rev + 1, bumped_txid = txid_current()
    WHERE public_revision.bumped_txid IS DISTINCT FROM txid_current();
    RETURN NULL;
END
$$
"""


def upgrade() -> None:
    # CREATE TRIGGER takes SHARE ROW EXCLUSIVE on a hot table: fail fast rather
    # than queue every write behind the migration (or deadlock with a
    # transaction writing the tables in the other order). A failure here fails
    # the deploy; rerun it.
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.create_table(
        "public_revision",
        sa.Column("id", sa.SmallInteger(), autoincrement=False, nullable=False),
        sa.Column("rev", sa.BigInteger(), server_default="0", nullable=False),
        sa.Column("bumped_txid", sa.BigInteger(), nullable=True),
        sa.CheckConstraint("id = 1", name="ck_public_revision_single"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.execute("INSERT INTO public_revision (id, rev) VALUES (1, 0)")
    op.execute(FUNCTION)
    for table in TABLES:
        op.execute(
            f"CREATE CONSTRAINT TRIGGER public_revision_row AFTER INSERT OR UPDATE "
            f"OR DELETE ON {table} DEFERRABLE INITIALLY DEFERRED "
            f"FOR EACH ROW EXECUTE FUNCTION public_revision_bump()"
        )
        op.execute(
            f"CREATE TRIGGER public_revision_truncate AFTER TRUNCATE ON {table} "
            f"FOR EACH STATEMENT EXECUTE FUNCTION public_revision_bump()"
        )


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '5s'")
    for table in reversed(TABLES):
        op.execute(f"DROP TRIGGER public_revision_truncate ON {table}")
        op.execute(f"DROP TRIGGER public_revision_row ON {table}")
    op.execute("DROP FUNCTION public_revision_bump()")
    op.drop_table("public_revision")
