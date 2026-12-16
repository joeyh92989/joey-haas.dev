"""Seed the closet profile's style words and weekly pattern (#554).

Sets `style_words` and `weekly_occasions` on the one closet_profile row, each
only while it still holds its default or an empty value. A field Joey has
edited is kept and reported. `dislikes` and every other field are never read
or written. The row is created when it does not exist yet.

Dry run by default. `--target local` (the default) reads DATABASE_URL through
load_config(), as the API does. `--target neon` reads DATABASE_URL_DIRECT the
way migrate_neon.py does: from the environment, else from the main checkout's
backend/.env, so it works from a worktree. Only the target's name is printed.
"""

from __future__ import annotations

import argparse
import asyncio
import os
import subprocess
import sys
from pathlib import Path
from urllib.parse import urlsplit

BACKEND = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND))

from sqlalchemy import select  # noqa: E402
from sqlalchemy.dialects.postgresql import insert  # noqa: E402
from sqlalchemy.ext.asyncio import AsyncSession  # noqa: E402

from closet.wardrobe.base import DEFAULT_WEEK, OCCASIONS  # noqa: E402
from config import load_config  # noqa: E402
from db import create_engine_and_sessionmaker  # noqa: E402
from models import ClosetProfile  # noqa: E402

STYLE_WORDS = ["casual", "smart casual", "put together"]
# Monday first: WFH Monday and Friday, office Tuesday to Thursday, open weekend.
WEEK = ["wfh", "office", "office", "office", "wfh", "weekend", "weekend"]

if len(WEEK) != 7 or any(day not in OCCASIONS for day in WEEK):
    raise SystemExit("WEEK must be seven valid occasions, Monday first")

LOCAL_HOSTS = ("localhost", "127.0.0.1", "::1")

# field -> (value to set, values that count as "not yet edited")
FIELDS = {
    "style_words": (STYLE_WORDS, ([],)),
    "weekly_occasions": (WEEK, ([], DEFAULT_WEEK)),
}


async def seed(session: AsyncSession, apply: bool) -> list[tuple[str, str, list, list]]:
    """One (field, outcome, before, after) per field; outcome is set or kept.

    Writes (and commits) only when `apply`. A field already holding the target
    value is "kept" too, so a second run changes nothing."""
    if apply:
        # The API may create the row at the same moment: insert only if absent,
        # then lock it so a concurrent edit cannot slip between read and write.
        await session.execute(
            insert(ClosetProfile).values(id=1).on_conflict_do_nothing()
        )
    query = select(ClosetProfile).where(ClosetProfile.id == 1)
    row = await session.scalar(query.with_for_update() if apply else query)
    if row is None:  # dry run, no row yet: show what a first save would hold
        row = ClosetProfile(id=1, style_words=[], weekly_occasions=[])
    report = []
    changed = False
    for field, (target, unedited) in FIELDS.items():
        before = list(getattr(row, field) or [])
        if before in unedited and before != target:
            setattr(row, field, list(target))
            report.append((field, "set", before, list(target)))
            changed = True
        else:
            report.append((field, "kept", before, before))
    if apply and changed:
        await session.commit()
    else:
        await session.rollback()
    return report


NEON_VARIABLE = "DATABASE_URL_DIRECT"


def neon_url() -> str:
    """DATABASE_URL_DIRECT, from the environment or the main checkout's .env."""
    url = os.environ.get(NEON_VARIABLE)
    if url:
        return url
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import migrate_neon

    missing = (
        f"{NEON_VARIABLE} is not set in the environment or the main checkout's .env"
    )
    try:
        env_file = migrate_neon.main_checkout_env()
        url = migrate_neon.read_variable(env_file.read_text())
    except (subprocess.CalledProcessError, OSError):
        raise SystemExit(missing) from None
    if not url:
        raise SystemExit(missing)
    return url


def host_of(url: str) -> str:
    """Only the hostname of a database URL: no user, password, port or path."""
    return urlsplit(url).hostname or "unknown"


def resolve_url(target: str) -> str:
    """The database URL for `local` (DATABASE_URL) or `neon` (DATABASE_URL_DIRECT)."""
    if target == "neon":
        return neon_url()
    return load_config().database_url


async def run(apply: bool, target: str = "local") -> None:
    url = resolve_url(target)
    host = host_of(url)
    print(f"Target: {target} (host: {host})")
    if apply and target == "local" and host not in LOCAL_HOSTS:
        raise SystemExit(
            "Refusing to --apply: DATABASE_URL is not a local host. "
            "Use --target neon for production."
        )
    engine, factory = create_engine_and_sessionmaker(url)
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
    parser = argparse.ArgumentParser(description=(__doc__ or "").partition("\n")[0])
    parser.add_argument(
        "--apply", action="store_true", help="write the fields (default: dry run)"
    )
    parser.add_argument(
        "--target",
        choices=("local", "neon"),
        default="local",
        help="local: DATABASE_URL; neon: DATABASE_URL_DIRECT (default: local)",
    )
    args = parser.parse_args()
    asyncio.run(run(args.apply, args.target))


if __name__ == "__main__":
    main()
