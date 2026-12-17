"""Replay recorded forecasts against the re-plan threshold (#826).

Pure: no database. A snapshot is one night's whole forecast fetch. The first
is the planning night: its read of each planned Denver day is the baseline.
Each later night is compared the way the nightly job does (`_weather_check`):
every plan day from tomorrow on is read again and `closet.weather_moved`
against the read the plan was made on; a moved day is a re-plan, and its
baseline becomes the new read, so a day counts once per move.

The count is an upper bound on what the job re-plans: it ignores pinned and
worn days and days with no lead, which the job skips. It also reads each
snapshot's own hours, not the merged `weather_hours` table or the latest
gridpoint the job reads.
"""

from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from typing import Any

import weather
from closet import domain as closet

PLAN_DAYS = 7


@dataclass(frozen=True)
class Snapshot:
    fetched_at: datetime
    hours: list[weather.Hour]


@dataclass(frozen=True)
class NightReport:
    night: date
    replanned: int = 0
    moved: list[tuple[date, str]] = field(default_factory=list)
    gap: bool = False  # no snapshot was recorded this night
    planning: bool = False  # the baseline night
    outside_window: bool = False  # every plan day is tonight or past


def hours_from_json(rows: Sequence[dict[str, Any]]) -> list[weather.Hour]:
    """The stored `weather_snapshots.hours` shape back into hours."""
    return [
        weather.Hour(
            datetime.fromisoformat(r["starts_at"]),
            r["temp_f"],
            r["precip_pct"],
            r["wind_mph"],
            r["short"],
        )
        for r in rows
    ]


def _night(snapshot: Snapshot) -> date:
    if snapshot.fetched_at.tzinfo is None:
        raise ValueError("Snapshot.fetched_at must be timezone-aware")
    return snapshot.fetched_at.astimezone(weather.DENVER_TZ).date()


def from_night(snapshots: Sequence[Snapshot], since: date) -> list[Snapshot]:
    """The snapshots taken on or after `since` (a Denver date)."""
    return [s for s in snapshots if _night(s) >= since]


def replay(
    snapshots: Sequence[Snapshot], plan_days: int = PLAN_DAYS, bike: bool = False
) -> list[NightReport]:
    """One report per calendar night from the first snapshot to the last,
    snapshots in `fetched_at` order; a night with none is a gap."""
    if not snapshots:
        return []
    first, *rest = snapshots
    start = _night(first) + timedelta(days=1)
    days = [start + timedelta(days=n) for n in range(plan_days)]
    baseline = {d: closet.read_weather(first.hours, d) for d in days}
    reports = [NightReport(_night(first), planning=True)]
    previous = _night(first)
    for snapshot in rest:
        tonight = _night(snapshot)
        reports.extend(
            NightReport(previous + timedelta(days=n), gap=True)
            for n in range(1, (tonight - previous).days)
        )
        if not any(day > tonight for day in days):
            reports.append(NightReport(tonight, outside_window=True))
            previous = max(previous, tonight)
            continue
        moved: list[tuple[date, str]] = []
        for day in days:
            if day <= tonight:
                continue
            after = closet.read_weather(snapshot.hours, day)
            shifted, why = closet.weather_moved(baseline[day], after, bike)
            if shifted:
                moved.append((day, why))
                baseline[day] = after
        reports.append(NightReport(tonight, len(moved), moved))
        previous = max(previous, tonight)
    return reports


def format_report(reports: Sequence[NightReport]) -> str:
    """Plain text, one line per snapshot night (a rerun adds a line)."""
    if not reports:
        return "no nights to report"
    lines = []
    for r in reports:
        head = f"{r.night.isoformat()} {r.night:%a}"
        if r.gap:
            lines.append(f"{head}  gap: no snapshot recorded")
        elif r.outside_window:
            lines.append(f"{head}  outside plan window, not compared")
        elif r.planning:
            lines.append(f"{head}  planning night (baseline)")
        else:
            line = f"{head}  re-planned {r.replanned}"
            if r.moved:
                line += ": " + "; ".join(f"{d:%a %m-%d} {why}" for d, why in r.moved)
            lines.append(line)
    return "\n".join(lines)
