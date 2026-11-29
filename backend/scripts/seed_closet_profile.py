"""Seed the closet profile's style words and weekly pattern (#554).

Sets `style_words` and `weekly_occasions` on the one closet_profile row, each
only while it still holds its default or an empty value. A field Joey has
edited is kept and reported. `dislikes` and every other field are never read
or written. The row is created when it does not exist yet.

Dry run by default. Reads DATABASE_URL through load_config(), as the API does.
"""

from __future__ import annotations

import argparse
import asyncio
import sys
from pathlib import Path

BACKEND = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND))

from sqlalchemy import select  # noqa: E402
from sqlalchemy.ext.asyncio import AsyncSession  # noqa: E402

from closet_routes import DEFAULT_WEEK, OCCASIONS  # noqa: E402
from config import load_config  # noqa: E402
from db import create_engine_and_sessionmaker  # noqa: E402
from models import ClosetProfile  # noqa: E402

STYLE_WORDS = ["casual", "smart casual", "put together"]
# Monday first: WFH Monday and Friday, office Tuesday to Thursday, open weekend.
WEEK = ["wfh", "office", "office", "office", "wfh", "weekend", "weekend"]

assert len(WEEK) == 7 and all(day in OCCASIONS for day in WEEK)

# field -> (value to set, values that count as "not yet edited")
FIELDS = {
    "style_words": (STYLE_WORDS, ([],)),
    "weekly_occasions": (WEEK, ([], DEFAULT_WEEK)),
}


async def seed(session: AsyncSession, apply: bool) -> list[tuple[str, str, list, list]]:
    """One (field, outcome, before, after) per field; outcome is set or kept.

    Writes (and commits) only when `apply`. A field already holding the target
    value is "kept" too, so a second run changes nothing."""
    row = await session.scalar(select(ClosetProfile).where(ClosetProfile.id == 1))
    created = row is None
    if row is None:
        row = ClosetProfile(id=1)
    report = []
    changed = created
    for field, (target, unedited) in FIELDS.items():
        before = list(getattr(row, field) or [])
        if before in unedited and before != target:
            setattr(row, field, list(target))
            report.append((field, "set", before, list(target)))
            changed = True
        else:
            report.append((field, "kept", before, before))
    if apply and changed:
        session.add(row)
        await session.commit()
    else:
        await session.rollback()
    return report


async def run(apply: bool) -> None:
    config = load_config()
    engine, factory = create_engine_and_sessionmaker(config.database_url)
    try:
        async with factory() as session:
            for field, outcome, before, after in await seed(session, apply):
                print(f"{field}: {outcome}")
                print(f"  before: {before}")
                if outcome == "set":
                    print(f"  after:  {after}")
            if not apply:
                print("Dry run: nothing changed. Re-run with --apply to write.")
    finally:
        await engine.dispose()


def main() -> None:
    """Command line entry: a dry run unless --apply is given."""
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument(
        "--apply", action="store_true", help="write the fields (default: dry run)"
    )
    asyncio.run(run(parser.parse_args().apply))


if __name__ == "__main__":
    main()
