"""GET /api/closet/whatif (#564): the rule picks for a date, an occasion and a
temperature. It must never write, never build a model and never take the lock."""

import asyncio
import json
import os
import uuid
from datetime import datetime, timedelta
from pathlib import Path

import pytest
from sqlalchemy import select

import closet
import weather
from closet_today_routes import NOTHING_TO_WEAR, WHATIF_AHEAD
from models import (
    ClosetDayOverride,
    ClosetProfile,
    ClosetSetting,
    Garment,
    GarmentFeedback,
    GarmentFeedbackKind,
    Outfit,
    OutfitGarment,
    OutfitPlan,
    OutfitPlanState,
    Wear,
    WeatherHour,
)
from tests.test_closet_today import DAY, SLOTS, client_for, seed
from tests.test_closet_week import iso
from tests.test_closet_week_read import (
    normalised,
    read_client,
    seed_the_week,
)

pytestmark = pytest.mark.asyncio

FIXTURE = Path(__file__).parent / "fixtures" / "whatif.json"
BODY_KEYS = {
    "today", "first", "last", "day", "occasion", "bike", "defaults", "temps",
    "day_weather", "plan",
}  # fmt: skip
# Every table a what-if could touch if it wrote.
TABLES = (
    OutfitPlan,
    Outfit,
    OutfitGarment,
    Wear,
    GarmentFeedback,
    ClosetDayOverride,
    ClosetSetting,
    ClosetProfile,
    Garment,
)


async def snapshot(factory):
    """Every column of every row of every table above."""
    async with factory() as session:
        found = {}
        for model in TABLES:
            columns = [c.key for c in model.__mapper__.column_attrs]
            rows = (await session.scalars(select(model))).all()
            found[model.__tablename__] = sorted(
                json.dumps(
                    {c: getattr(r, c) for c in columns}, default=str, sort_keys=True
                )
                for r in rows
            )
        return found


def ids(outfit):
    return [g["id"] for g in outfit["garments"]]


def stage(plan, slot, rule):
    """The count a slot has after `rule`, or None when the rule is not shown."""
    for item in plan["funnel"][slot]["stages"]:
        if item["rule"] == rule:
            return item["count"]
    return None


def at(day, hour, temp, short="Clear"):
    return WeatherHour(
        gridpoint="BOU",
        starts_at=datetime.combine(day, datetime.min.time(), weather.DENVER_TZ)
        + timedelta(hours=hour),
        temp_f=temp,
        precip_pct=0,
        wind_mph=3,
        short=short,
    )


def lerp(hour, known, temps):
    before = max((k for k in known if k <= hour), default=known[0])
    after = min((k for k in known if k >= hour), default=known[-1])
    if before == after:
        return temps[before]
    share = (hour - before) / (after - before)
    return temps[before] + share * (temps[after] - temps[before])


async def seed_hours(factory, day=DAY, temps=None):
    """A forecast for `day`: 30° at 7, up to 48° in the afternoon. Every
    waking hour is cached (a day with fewer reads as normals, #561): the
    given hours are the figures, the ones between them are interpolated."""
    temps = temps or {7: 30, 9: 34, 11: 40, 13: 46, 15: 48, 18: 42}
    known = sorted(temps)
    every = {
        hour: temps.get(hour) if hour in temps else round(lerp(hour, known, temps))
        for hour in range(7, 19)
    }
    async with factory() as session:
        session.add_all(at(day, hour, temp) for hour, temp in every.items())
        await session.commit()


async def get(client, **query):
    return await client.get("/api/closet/whatif", params=query)


async def test_signed_out_is_401(sessionmaker_for_test):
    async with read_client(sessionmaker_for_test, signed_in=False) as client:
        assert (await get(client)).status_code == 401


async def test_the_answer_has_its_keys_and_the_server_fills_the_defaults(
    sessionmaker_for_test,
):
    await seed(sessionmaker_for_test)
    async with read_client(sessionmaker_for_test) as client:
        response = await get(client)
    assert response.status_code == 200
    body = response.json()
    assert set(body) == BODY_KEYS
    assert body["today"] == body["day"] == iso(0)
    assert body["first"] == iso(-7) and body["last"] == iso(WHATIF_AHEAD)
    # DAY is a Tuesday: the default week says office, no bike
    assert (body["occasion"], body["bike"]) == ("office", False)
    assert body["defaults"] == {"occasion": "office", "bike": False}
    plan = body["plan"]
    assert (plan["day"], plan["occasion"], plan["bike"]) == (iso(0), "office", False)
    assert list(plan["funnel"]) == SLOTS


async def test_nothing_is_stored(sessionmaker_for_test):
    """After many what-ifs (typed and not, today and +3, other occasions and
    bike) every row of every table is as it was, and no row exists for a date
    that had none."""
    factory = sessionmaker_for_test
    await seed_the_week(factory)
    # a swap makes a pinned day carry `lead.swaps`
    async with client_for(factory, no_model=True) as client:
        async with factory() as session:
            spare = str(
                await session.scalar(select(Garment.id).where(Garment.name == "top 7"))
            )
        swapped = await client.post(
            f"/api/closet/plans/{iso(4)}/swap",
            json={"slot": "top", "garment_id": spare},
        )
        assert swapped.status_code == 200 and swapped.json()["state"] == "pinned"
    async with factory() as session:
        session.add(ClosetSetting(key="rank.images", value={"enabled": True}))
        session.add(
            Wear(
                garment_id=(await session.scalar(select(Garment.id).limit(1))),
                worn_on=DAY - timedelta(days=3),
            )
        )
        await session.commit()
    before = await snapshot(factory)
    plans = {(r.state.value, r.queue_state.value) for r in await _plans(factory)}
    # projected, pinned (swapped), worn and a waiting one are all there
    assert {"projected", "pinned", "worn"} <= {state for state, _ in plans}
    assert ("projected", "waiting") in plans
    assert before["closet_settings"] and before["wears"] and before["garment_feedback"]
    async with read_client(factory) as client:  # provider_factory raises
        for query in (
            {},
            {"low": 20, "high": 35},
            {"day": iso(3)},
            {"day": iso(3), "low": 60, "high": 80, "occasion": "weekend"},
            {"day": iso(40), "bike": "true"},
            {"day": iso(-7), "occasion": "event"},
            {"day": iso(WHATIF_AHEAD)},
            {"occasion": "weekend", "bike": "true", "low": -20, "high": 110},
        ):
            assert (await get(client, **query)).status_code == 200, query
    assert await snapshot(factory) == before


async def _plans(factory):
    async with factory() as session:
        return list((await session.scalars(select(OutfitPlan))).all())


async def test_no_model_is_built_or_asked(sessionmaker_for_test):
    await seed(sessionmaker_for_test)
    async with read_client(sessionmaker_for_test) as client:  # factory raises
        bodies = [
            (await get(client)).json(),
            (await get(client, low=20, high=35)).json(),
            (await get(client, occasion="event")).json(),
        ]
    for body in bodies:
        plan = body["plan"]
        assert plan["ranked_by"] == "template"
        assert plan["model_note"] in (None, NOTHING_TO_WEAR)
        assert plan["photos"] is None
        for outfit in [plan["lead"], *plan["alternatives"]]:
            if outfit is not None:
                assert outfit["ranked_by"] == "template"


async def test_it_answers_while_the_job_lock_is_held(sessionmaker_for_test):
    await seed(sessionmaker_for_test)
    lock = asyncio.Lock()
    async with lock:
        async with read_client(sessionmaker_for_test, lock=lock) as client:
            response = await get(client, low=30, high=50)
            busy = await client.post(
                "/api/closet/week/plan", json={"start": iso(0), "days": 1}
            )
    assert response.status_code == 200
    assert busy.status_code == 409  # the lock really was held


async def test_the_funnel_matches_the_pickers_for_the_same_inputs(
    sessionmaker_for_test,
):
    """With no provider, Today stores the rule picks. A what-if for today with
    the same occasion and bike must be the same question, answered the same."""
    await seed(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        today = (await client.get("/api/closet/today")).json()
        stored = today["plan"]
        asked = (
            await get(
                client,
                day=iso(0),
                occasion=stored["occasion"],
                bike=str(stored["bike"]).lower(),
            )
        ).json()["plan"]
    assert stored["ranked_by"] == "template"
    assert asked["funnel"] == stored["funnel"]
    assert asked["relaxed"] == stored["relaxed"]
    assert ids(asked["lead"]) == ids(stored["lead"])
    assert [ids(o) for o in asked["alternatives"]] == [
        ids(o) for o in stored["alternatives"]
    ]
    assert asked["weather"] == stored["weather"]
    assert asked["footnote"] == stored["footnote"]


async def test_the_funnel_matches_the_picker_on_a_forecast_day(sessionmaker_for_test):
    await seed(sessionmaker_for_test)
    await seed_hours(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        stored = (await client.get("/api/closet/today")).json()["plan"]
        body = (await get(client)).json()
    assert body["temps"] == "forecast" and stored["weather"]["forecast"] is True
    assert body["plan"]["funnel"] == stored["funnel"]
    assert ids(body["plan"]["lead"]) == ids(stored["lead"])


async def test_a_typed_read_sets_the_layers(sessionmaker_for_test):
    await seed(sessionmaker_for_test)
    async with read_client(sessionmaker_for_test) as client:
        cold = (await get(client, low=20, high=35)).json()
        warm = (await get(client, low=70, high=85)).json()
    assert {"outer", "mid"} <= set(cold["plan"]["funnel"])
    assert not {"outer", "mid"} & set(warm["plan"]["funnel"])
    for body, (low, high) in ((cold, (20, 35)), (warm, (70, 85))):
        weather_read = body["plan"]["weather"]
        assert body["temps"] == "typed"
        assert (weather_read["low"], weather_read["high"]) == (low, high)
        assert weather_read["forecast"] is False
        assert weather_read["hours"] == []
        assert not weather_read["sentence"].startswith("No forecast")
        assert weather_read["wet"] is False and weather_read["snow"] is False
    assert cold["plan"]["weather"]["sentence"].startswith("Freezing morning")
    # the date's own read still comes back, for "Use the forecast"
    assert cold["day_weather"]["forecast"] is False
    assert (cold["day_weather"]["low"], cold["day_weather"]["high"]) == (25, 52)


async def test_untyped_reads_the_forecast_else_the_months_normals(
    sessionmaker_for_test,
):
    await seed(sessionmaker_for_test)
    async with read_client(sessionmaker_for_test) as client:
        normals = (await get(client)).json()
        await seed_hours(sessionmaker_for_test, DAY)
        forecast = (await get(client)).json()
        later = (await get(client, day=iso(5))).json()  # no hours that far on
    low, high = closet.NORMALS[DAY.month]
    assert normals["temps"] == "normals"
    assert (normals["plan"]["weather"]["low"], normals["plan"]["weather"]["high"]) == (
        low,
        high,
    )
    assert normals["plan"]["weather"]["sentence"].startswith("No forecast yet")
    assert normals["day_weather"] == normals["plan"]["weather"]
    assert forecast["temps"] == "forecast"
    assert forecast["plan"]["weather"]["forecast"] is True
    assert (
        forecast["plan"]["weather"]["low"],
        forecast["plan"]["weather"]["high"],
    ) == (
        30,
        48,
    )
    assert forecast["day_weather"] == forecast["plan"]["weather"]
    assert later["temps"] == "normals"


async def test_only_real_wears_count(sessionmaker_for_test):
    """A top planned (projected) for the day before is still in the top pool;
    a top really worn (a `wears` row) the day before is cut by `repeat`."""
    factory = sessionmaker_for_test
    garment = await seed(factory)
    async with read_client(factory) as client:
        base = (await get(client)).json()["plan"]
    assert stage(base, "top", "repeat") == 3
    # the lead's top is planned for yesterday (a projected row), not worn
    lead_top = next(g["id"] for g in base["lead"]["garments"] if g["slot"] == "top")
    yesterday = {**base, "day": iso(-1)}
    async with factory() as session:
        session.add(
            OutfitPlan(
                day=DAY - timedelta(days=1),
                occasion="office",
                bike=False,
                body=yesterday,
                state=OutfitPlanState.PROJECTED,
            )
        )
        await session.commit()
    async with read_client(factory) as client:
        planned = (await get(client)).json()["plan"]
    assert planned["funnel"] == base["funnel"]
    assert lead_top in {
        g["id"] for o in [planned["lead"]] for g in o["garments"]
    }  # still free to be picked
    # now it really was worn yesterday
    async with factory() as session:
        session.add(
            Wear(garment_id=uuid.UUID(lead_top), worn_on=DAY - timedelta(days=1))
        )
        await session.commit()
    async with read_client(factory) as client:
        worn = (await get(client)).json()["plan"]
    assert stage(worn, "top", "repeat") == 2
    assert lead_top not in {g["id"] for g in worn["lead"]["garments"]}
    assert set(garment.values()) >= {lead_top}


async def test_answers_in_force_for_the_date_and_occasion_apply(
    sessionmaker_for_test,
):
    factory = sessionmaker_for_test
    ids_by_name = await seed(factory)
    async with read_client(factory) as client:
        base = (await get(client)).json()["plan"]
    assert stage(base, "top", "turned_down") == 3
    async with factory() as session:
        session.add_all(
            [
                GarmentFeedback(
                    garment_id=uuid.UUID(ids_by_name["navy oxford"]),
                    kind=GarmentFeedbackKind.NOT_TODAY,
                    day=DAY,
                ),
                GarmentFeedback(
                    garment_id=uuid.UUID(ids_by_name["white shirt"]),
                    kind=GarmentFeedbackKind.NEVER_FOR_OCCASION,
                    occasion="office",
                ),
                GarmentFeedback(  # another date: not in force
                    garment_id=uuid.UUID(ids_by_name["blue shirt"]),
                    kind=GarmentFeedbackKind.NOT_TODAY,
                    day=DAY + timedelta(days=1),
                ),
            ]
        )
        await session.commit()
    async with read_client(factory) as client:
        office = (await get(client)).json()["plan"]
        weekend = (await get(client, occasion="weekend")).json()["plan"]
        tomorrow = (await get(client, day=iso(1))).json()["plan"]
    assert stage(office, "top", "turned_down") == 1  # only the blue shirt is left
    assert stage(weekend, "top", "turned_down") == 2  # the never is office's
    # tomorrow: the oxford's not_today was for today; the blue shirt's applies
    assert stage(tomorrow, "top", "turned_down") == 1  # the white shirt (office)
    names = {g["name"] for g in office["lead"]["garments"]}
    assert not names & {"navy oxford", "white shirt"}


async def test_an_override_sets_the_defaults(sessionmaker_for_test):
    factory = sessionmaker_for_test
    await seed(factory)
    async with factory() as session:
        session.add(ClosetDayOverride(day=DAY, occasion="weekend", bike=True))
        await session.commit()
    async with read_client(factory) as client:
        body = (await get(client)).json()
        asked = (await get(client, occasion="office", bike="false")).json()
    assert (body["occasion"], body["bike"]) == ("weekend", True)
    assert body["defaults"] == {"occasion": "weekend", "bike": True}
    assert body["plan"]["occasion"] == "weekend" and body["plan"]["bike"] is True
    # what was asked wins; the defaults still echo the date's own
    assert (asked["occasion"], asked["bike"]) == ("office", False)
    assert asked["defaults"] == {"occasion": "weekend", "bike": True}


@pytest.mark.parametrize(
    "query",
    [
        {"low": 20},
        {"high": 35},
        {"low": 40, "high": 30},
        {"low": -21, "high": 30},
        {"low": 10, "high": 111},
        {"day": -8},
        {"day": WHATIF_AHEAD + 1},
        {"occasion": "gala"},
    ],
)
async def test_bad_inputs_are_422(sessionmaker_for_test, query):
    await seed(sessionmaker_for_test)
    if "day" in query:
        query = {"day": iso(query["day"])}
    async with read_client(sessionmaker_for_test) as client:
        response = await get(client, **query)
    assert response.status_code == 422


async def test_the_422_words_for_the_page(sessionmaker_for_test):
    async with read_client(sessionmaker_for_test) as client:
        one = await get(client, low=20)
        order = await get(client, low=40, high=30)
        early = await get(client, day=iso(-8))
        edge_back = await get(client, day=iso(-7))
        edge_ahead = await get(client, day=iso(WHATIF_AHEAD))
    assert one.json()["detail"] == "Give both a low and a high, or neither"
    assert order.json()["detail"] == "The low must not be above the high"
    assert early.json()["detail"] == "Pick a day from 7 days back to 365 days ahead"
    assert edge_back.status_code == 200 and edge_ahead.status_code == 200


async def test_a_closet_with_nothing_that_fits_answers_with_the_funnel(
    sessionmaker_for_test,
):
    """An empty closet: no lead, the nothing-to-wear note, the funnel still there."""
    async with read_client(sessionmaker_for_test) as client:
        body = (await get(client)).json()
    plan = body["plan"]
    assert plan["lead"] is None and plan["alternatives"] == []
    assert plan["model_note"] == NOTHING_TO_WEAR
    assert plan["footnote"]["active"] == 0
    assert set(plan["funnel"]) == set(SLOTS)


# --- the fixture the frontend's lib and tests copy -------------------------


async def fixture_text(factory):
    """Three answers on one synthetic closet: a forecast day, a typed cold day
    (outer and mid) and a day where nothing fits
    (every piece turned down for the occasion)."""
    names = await seed(factory)
    await seed_hours(factory)
    async with factory() as session:
        session.add_all(
            GarmentFeedback(
                garment_id=uuid.UUID(names[name]),
                kind=GarmentFeedbackKind.NEVER_FOR_OCCASION,
                occasion="event",
            )
            for name in names
        )
        await session.commit()
    async with read_client(factory) as client:
        answers = {
            "forecast": (await get(client)).json(),
            "typed_cold": (await get(client, low=20, high=35)).json(),
            "nothing_fits": (await get(client, occasion="event")).json(),
        }
    assert answers["nothing_fits"]["plan"]["lead"] is None
    return normalised(answers)


async def test_the_fixture_matches_the_route(sessionmaker_for_test):
    """The frontend's copy is this very body: drift fails here. To refresh it,
    run the writer below (WRITE_WHATIF_FIXTURE=1)."""
    assert await fixture_text(sessionmaker_for_test) == FIXTURE.read_text()


@pytest.mark.skipif(
    not os.environ.get("WRITE_WHATIF_FIXTURE"), reason="a writer, not a check"
)
async def test_write_the_fixture(sessionmaker_for_test):
    FIXTURE.write_text(await fixture_text(sessionmaker_for_test))
