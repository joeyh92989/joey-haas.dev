"""Query-count pins for the public loaders (#1009, #1010).

Counts statements per table with a cursor hook, over the fixture the golden
snapshot uses (tests/test_public_loaders_snapshot.py).
"""

import re
from contextlib import contextmanager

from sqlalchemy import event

from tests.test_public_loaders_snapshot import (
    clock,  # noqa: F401 -- the autouse frozen clock
)

TABLES = (
    "items",
    "recommendations",
    "comic_volumes",
    "comic_issues",
    "shelf_lists",
    "shelf_list_entries",
    "playthroughs",
)


@contextmanager
def counting(engine):
    seen: list[str] = []

    def record(conn, cursor, statement, *args):
        seen.append(statement)

    event.listen(engine.sync_engine, "before_cursor_execute", record)
    try:
        yield seen
    finally:
        event.remove(engine.sync_engine, "before_cursor_execute", record)


def per_table(statements: list[str]) -> dict[str, int]:
    """Statements that read each table, by FROM or JOIN."""
    return {
        table: sum(
            1 for sql in statements if re.search(rf"\b(FROM|JOIN) {table}\b", sql)
        )
        for table in TABLES
    }
