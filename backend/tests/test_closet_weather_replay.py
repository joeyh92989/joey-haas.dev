"""The re-plan threshold against a week of nightly forecasts (#561).

No real week of forecasts is recorded (`weather_hours` keeps one row per hour
and each fetch overwrites the last), so the seven nights are synthesized from
the one real NWS response in `fixtures/nws_hourly.json`: its six full days
are the first six days of the planned week, the seventh is past the forecast
and stays on normals. Each later night's fetch carries a deterministic drift
of up to 3 degrees F from the planning night's, as a settled week's forecasts
do, and
the front variant drops days 4 to 6 by 15 degrees from the third night on.
A real replay waits on recording the forecast history (a follow-up story).
"""

import json
from datetime import date, timedelta
from pathlib import Path

import pytest
from sqlalchemy import delete

import weather
from closet import domain as closet
from models import OutfitPlanState, WeatherHour
from tests.test_closet_week import seed_week
from tests.test_closet_week_job import (
    SATURDAY,
    START,
    WeekProvider,
    iso,
    night,
    pin_day,
    rows,
    status,
    weather_notes,
)

pytestmark = pytest.mark.asyncio

FIXTURE = Path(__file__).parent / "fixtures" / "nws_hourly.json"
# The fixture's first full day (10 November) is the planned week's Sunday.
SHIFT = START - date(2026, 11, 10)
FRONT_NIGHT = 2
FRONT_OFFSETS = (3, 4, 5)  # Wednesday to Friday
FRONT = -15


def drift(night_no: int, offset: int) -> int:
    """Between -3 and 3 degrees from the planning night's forecast, the same
    for a whole day; none on the planning night, which is the baseline."""
    return 0 if night_no == 0 else (night_no * 3 + offset * 5) % 7 - 3


def fetch(night_no: int, front: bool) -> list[weather.Hour]:
    """The hours the weather job would cache on night `night_no`: NWS sends
    the hours from now on, so only the days after tonight."""
    tonight = SATURDAY + timedelta(days=night_no)
    out = []
    for hour in weather.parse_periods(json.loads(FIXTURE.read_text())):
        starts = hour.starts_at + SHIFT
        offset = (starts.astimezone(weather.DENVER_TZ).date() - START).days
        if starts.astimezone(weather.DENVER_TZ).date() <= tonight:
            continue
        change = drift(night_no, offset)
        if front and night_no >= FRONT_NIGHT and offset in FRONT_OFFSETS:
            change += FRONT
        out.append(
            weather.Hour(
                starts, hour.temp_f + change, hour.precip_pct, hour.wind_mph, hour.short
            )
        )
    return out


def read_of(night_no: int, offset: int, front: bool) -> closet.WeatherRead:
    return closet.read_weather(fetch(night_no, front), START + timedelta(days=offset))


async def cache(factory, night_no: int, front: bool) -> None:
    async with factory() as session:
        await session.execute(delete(WeatherHour))
        session.add_all(
            WeatherHour(
                gridpoint="BOU",
                starts_at=h.starts_at,
                temp_f=h.temp_f,
                precip_pct=h.precip_pct,
                wind_mph=h.wind_mph,
                short=h.short,
            )
            for h in fetch(night_no, front)
        )
        await session.commit()


async def run_nights(factory, front: bool, pin: int | None = None):
    """Seven nightly runs, the first the planning night; each a list of
    (summary, provider)."""
    await seed_week(factory)
    ran = []
    for night_no in range(7):
        await cache(factory, night_no, front)
        provider = WeekProvider()
        summary = await night(
            factory, provider, today=SATURDAY + timedelta(days=night_no)
        )
        if night_no == 0 and pin is not None:
            await pin_day(factory, pin)
        ran.append((summary, provider))
    return ran


async def test_the_replay_crosses_lines_the_minimum_move_keeps_quiet():
    """Not vacuous: without `MOVE_MIN_DEGREES` this drift re-plans days."""
    crossings = 0
    for night_no in range(1, 7):
        for offset in range(night_no + 1, 6):
            before, after = read_of(0, offset, False), read_of(night_no, offset, False)
            assert abs(closet.weather_change(before, after)) < closet.MOVE_MIN_DEGREES
            crossings += closet.layer_slots(before, False) != closet.layer_slots(
                after, False
            ) or closet.targets(before, False) != closet.targets(after, False)
    assert crossings >= 3


async def test_a_settled_week_is_never_replanned(sessionmaker_for_test):
    ran = await run_nights(sessionmaker_for_test, front=False)
    planning, *rest = ran
    assert planning[0]["acted"] is True and len(planning[1].calls) == 1
    for summary, provider in rest:
        assert provider.calls == []
        assert (summary["acted"], summary["replanned"]) == (False, 0)
        assert summary["pinned_notes"] == 0
    saved = await status(sessionmaker_for_test)
    assert saved is not None
    assert (saved["replanned"], saved["pinned_notes"]) == (0, 0)
    assert all(r.body["picked_by"] == "full" for r in await rows(sessionmaker_for_test))


async def test_a_front_replans_the_unpinned_days_it_reaches_once(
    sessionmaker_for_test,
):
    factory = sessionmaker_for_test
    ran = await run_nights(factory, front=True, pin=4)
    (_, first), *rest = ran
    assert len(first.calls) == 1
    for night_no, (summary, provider) in enumerate(rest, start=1):
        if night_no != FRONT_NIGHT:
            assert provider.calls == [], night_no
            assert summary["replanned"] == 0, night_no
    summary, provider = rest[FRONT_NIGHT - 1]
    assert len(provider.calls) == 1
    prompt, schema, _ = provider.calls[0]
    assert iso(3) in prompt and iso(5) in prompt and iso(4) not in prompt
    assert schema["properties"]["days"]["minItems"] == 2
    assert (summary["replanned"], summary["pinned_notes"]) == (2, 1)
    # The pinned day keeps its outfit and says how the weather changed.
    row, notes = await weather_notes(factory, 4)
    assert row.state == OutfitPlanState.PINNED
    (note,) = notes
    degrees = int(note.split()[0])
    assert note.endswith("degrees colder than when you pinned this")
    assert 12 <= degrees <= 18
    # The re-planned days now carry the front's read; the pinned day keeps
    # the read it was planned on. One call in all after the planning night's.
    by_day = {r.day: r for r in await rows(factory)}
    for offset in FRONT_OFFSETS:
        stored = by_day[START + timedelta(days=offset)].body["weather"]
        planned_on = read_of(0, offset, False)
        if offset == 4:
            assert stored["low"] == planned_on.low
        else:
            assert stored["low"] <= planned_on.low - 10
    assert sum(len(p.calls) for _, p in ran) == 2
    assert [s["pinned_notes"] for s, _ in rest] == [0, 1, 1, 1, 0, 0]
