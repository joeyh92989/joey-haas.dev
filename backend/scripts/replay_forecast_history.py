"""Replay the recorded forecast history against the re-plan threshold (#826).

Reads `weather_snapshots` (the last 21 days, oldest first) and prints, per
night, how many planned days the closet's `weather_moved` rule would have
re-planned, and why. The first snapshot is the planning night. A night with no
snapshot prints as a gap; a night past the 7-day plan window prints as outside
it (use --since to start at a real planning night). Read only; the logic is
`closet/forecast_replay.py`.

Run from backend/ (the database is DATABASE_URL, or --database-url):

    ./.venv/bin/python scripts/replay_forecast_history.py
"""

from __future__ import annotations

import argparse
import asyncio
import os
import sys
from datetime import UTC, date, datetime, timedelta
from pathlib import Path

BACKEND = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND))

from closet.forecast_replay import (  # noqa: E402
    Snapshot,
    format_report,
    from_night,
    hours_from_json,
    replay,
)

WINDOW = timedelta(days=21)


async def load(url: str) -> list[Snapshot]:
    from sqlalchemy import select
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

    from db import connect_args_for, normalize_async_url
    from models import WeatherSnapshot

    url = normalize_async_url(url)
    engine = create_async_engine(url, connect_args=connect_args_for(url))
    try:
        async with async_sessionmaker(engine)() as session:
            rows = await session.execute(
                select(WeatherSnapshot.fetched_at, WeatherSnapshot.hours)
                .where(WeatherSnapshot.fetched_at >= datetime.now(UTC) - WINDOW)
                .order_by(WeatherSnapshot.fetched_at)
            )
            return [Snapshot(at, hours_from_json(h)) for at, h in rows.all()]
    finally:
        await engine.dispose()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=(__doc__ or "").split("\n")[0])
    parser.add_argument(
        "--database-url",
        default=os.environ.get("DATABASE_URL"),
        help="database holding weather_snapshots (or DATABASE_URL)",
    )
    parser.add_argument("--bike", action="store_true", help="read days as bike days")
    parser.add_argument(
        "--since",
        type=date.fromisoformat,
        help="YYYY-MM-DD: plan on the first snapshot at or after this Denver date",
    )
    args = parser.parse_args(argv)
    if not args.database_url:
        from dotenv import load_dotenv
        from migrate_neon import main_checkout_env

        load_dotenv(main_checkout_env())
        args.database_url = os.environ.get("DATABASE_URL")
    if not args.database_url:
        parser.error("--database-url (or DATABASE_URL) is required")
    snapshots = asyncio.run(load(args.database_url))
    if args.since:
        snapshots = from_night(snapshots, args.since)
    if len(snapshots) < 2:
        print(
            f"{len(snapshots)} snapshot(s) to replay (last 21 days"
            f"{f', since {args.since}' if args.since else ''}): a replay needs "
            "at least 2 (the weather job records one per night)."
        )
        return 1
    print(format_report(replay(snapshots, bike=args.bike)))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
