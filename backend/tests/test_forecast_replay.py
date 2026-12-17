"""The forecast-history replay (#826): the re-plan threshold against recorded
nightly fetches. A week of fetches is built from the same fixture and drift as
`test_closet_weather_replay.py`, then fed through the pure replay."""

import json
from datetime import datetime, time, timedelta

import pytest

import weather
from closet import forecast_replay as replay_mod
from closet.forecast_replay import (
    Snapshot,
    format_report,
    from_night,
    hours_from_json,
    replay,
)
from tests.test_closet_weather_replay import FRONT_NIGHT, fetch
from tests.test_closet_week_job import SATURDAY, START


def week(front: bool, skip: frozenset[int] = frozenset()) -> list[Snapshot]:
    """Seven nightly fetches at 22:00 Denver time, the first the planning
    night; `skip` drops nights as a failed fetch would."""
    out = []
    for night_no in range(7):
        if night_no in skip:
            continue
        fetched = datetime.combine(
            SATURDAY + timedelta(days=night_no), time(22), tzinfo=weather.DENVER_TZ
        )
        out.append(Snapshot(fetched, fetch(night_no, front)))
    return out


def test_a_settled_week_replans_nothing():
    reports = replay(week(front=False), plan_days=7)
    assert [r.night for r in reports] == [
        SATURDAY + timedelta(days=n) for n in range(7)
    ]
    assert all(r.replanned == 0 and not r.moved and not r.gap for r in reports)


def test_a_front_replans_each_day_once_on_the_night_it_arrives():
    reports = replay(week(front=True), plan_days=7)
    by_night = {r.night: r for r in reports}
    front_night = by_night[SATURDAY + timedelta(days=FRONT_NIGHT)]
    assert front_night.replanned == 3
    assert [d for d, _ in front_night.moved] == [
        START + timedelta(days=n) for n in (3, 4, 5)
    ]
    assert all(why for _, why in front_night.moved)
    # Baseline updates: no later night re-plans the same days again.
    assert sum(r.replanned for r in reports) == 3
    assert all(r.replanned == 0 for r in reports if r is not front_night)


def test_a_missing_night_is_reported_as_a_gap():
    reports = replay(week(front=False, skip=frozenset({3})), plan_days=7)
    gaps = [r for r in reports if r.gap]
    assert [r.night for r in gaps] == [SATURDAY + timedelta(days=3)]
    assert len(reports) == 7
    assert "gap" in format_report(reports).splitlines()[3]


def test_a_front_is_still_caught_after_a_gap():
    reports = replay(week(front=True, skip=frozenset({1})), plan_days=7)
    assert sum(r.replanned for r in reports) == 3


def test_fewer_than_two_snapshots_replay_to_nothing_or_the_planning_night():
    assert replay([], plan_days=7) == []
    one = replay(week(front=False)[:1], plan_days=7)
    assert len(one) == 1
    assert one[0].planning


def test_nights_past_the_plan_window_are_not_compared():
    reports = replay(week(front=False), plan_days=3)
    # Plan days are SATURDAY+1..+3; nights from +3 on have none left.
    outside = [r.night for r in reports if r.outside_window]
    assert outside == [SATURDAY + timedelta(days=n) for n in (3, 4, 5, 6)]
    assert all(r.replanned == 0 for r in reports)
    lines = format_report(reports).splitlines()
    assert "outside plan window, not compared" in lines[3]
    assert "re-planned 0" in lines[2]


def test_since_starts_the_replay_at_a_real_planning_night():
    snaps = week(front=False)
    later = from_night(snaps, SATURDAY + timedelta(days=2))
    assert len(later) == 5
    reports = replay(later, plan_days=3)
    assert reports[0].planning and reports[0].night == SATURDAY + timedelta(days=2)
    assert not reports[1].outside_window


def test_a_naive_fetched_at_is_rejected():
    naive = Snapshot(datetime(2026, 11, 14, 22), [])  # noqa: DTZ001
    with pytest.raises(ValueError, match="timezone-aware"):
        replay([naive])


def test_the_script_exits_1_with_fewer_than_two_snapshots(monkeypatch, capsys):
    import scripts.replay_forecast_history as script

    async def one(url):
        return week(front=False)[:1]

    monkeypatch.setattr(script, "load", one)
    assert script.main(["--database-url", "postgresql://x/y"]) == 1
    assert "needs at least 2" in capsys.readouterr().out.replace("\n", " ")


def test_hours_round_trip_what_the_weather_job_stores():
    hours = fetch(0, True)[:30]
    stored = json.loads(
        json.dumps(
            [
                {
                    "starts_at": h.starts_at.isoformat(),
                    "temp_f": h.temp_f,
                    "precip_pct": h.precip_pct,
                    "wind_mph": h.wind_mph,
                    "short": h.short,
                }
                for h in hours
            ]
        )
    )
    back = hours_from_json(stored)
    assert back == hours
    assert all(isinstance(h, weather.Hour) for h in back)


def test_the_report_is_one_line_per_snapshot_night():
    text = format_report(replay(week(front=True), plan_days=7))
    lines = text.splitlines()
    assert len(lines) == 7
    assert "planning" in lines[0]
    assert "re-planned 3" in lines[FRONT_NIGHT]
    assert replay_mod.format_report([]) == "no nights to report"
