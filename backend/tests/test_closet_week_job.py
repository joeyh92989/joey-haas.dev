"""The weekly baseline job (#560): `POST /api/closet/jobs/week`, with a fake
judgement model. The rule week is the base, one call upgrades it."""

import re
import uuid
from contextlib import asynccontextmanager
from datetime import date, timedelta

import pytest
from fastapi import FastAPI
from httpx2 import ASGITransport, AsyncClient
from sqlalchemy import delete, select, text
from starlette.middleware.sessions import SessionMiddleware

import weather
from closet.today_routes import create_closet_today_router
from llm import GeminiProvider, LLMError, ModelUnavailable
from models import (
    ClosetProfile,
    ClosetSetting,
    Garment,
    GarmentCategory,
    OutfitPlan,
    OutfitPlanQueue,
    OutfitPlanState,
    WeatherHour,
)
from tests.test_closet_today import FakeProvider, choose, seed
from tests.test_closet_week import seed_week

pytestmark = pytest.mark.asyncio

SATURDAY = date(2026, 11, 14)  # tomorrow is Sunday, the default plan day
START = SATURDAY + timedelta(days=1)
MODEL = "gemini-test-judgement"


def iso(offset: int) -> str:
    return (START + timedelta(days=offset)).isoformat()


class WeekProvider:
    """A judgement model: answers the week prompt with the first garment of
    each slot for every day it lists, after `mutate` (a callable on the
    answer's `days`) has had its say. Records the calls."""

    def __init__(self, *, mutate=None, fail: Exception | None = None, during=None):
        self.mutate = mutate
        self.fail = fail
        self.during = during
        self.calls: list[tuple[str, dict, int]] = []

    async def complete_json(
        self, prompt, schema, images=None, *, budget_seconds=None, trace=None
    ):
        self.calls.append((prompt, schema, len(images or [])))
        if self.during is not None:
            await self.during()
        if self.fail is not None:
            raise self.fail
        if trace is not None:
            trace.answered_by = MODEL
        days = []
        current = None
        for line in prompt.split("Days:\n", 1)[1].splitlines():
            head = re.match(r"(\d{4}-\d{2}-\d{2}) \(", line)
            if head:
                current = {"date": head.group(1), "slots": []}
                days.append(current)
            elif current is not None:
                slot = re.match(r"  (outer|mid|top|bottom|shoes): ([\d, ]+)$", line)
                if slot:
                    current["slots"].append(int(slot.group(2).split(",")[0]))
        answer = [
            {
                "date": d["date"],
                "outfits": [{"indices": d["slots"], "reason": "Fits the day."}],
            }
            for d in days
        ]
        if self.mutate is not None:
            answer = self.mutate(answer)
        return {"days": answer}


@asynccontextmanager
async def week_client(
    factory, week=None, quick=None, today=SATURDAY, signed_in=True, judgement=True
):
    app = FastAPI()
    app.include_router(
        create_closet_today_router(
            factory,
            provider_factory=None if quick is None else (lambda: quick),
            judgement_factory=(lambda: week) if judgement and week else None,
            today=lambda: today,
        )
    )
    if signed_in:

        @app.middleware("http")
        async def _sign_in(request, call_next):
            request.session["user"] = {"sub": "1", "email": "admin@example.com"}
            return await call_next(request)

    app.add_middleware(SessionMiddleware, secret_key="test-secret", https_only=False)
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://testserver"
    ) as client:
        yield client


async def rows(factory):
    async with factory() as session:
        return list(await session.scalars(select(OutfitPlan).order_by(OutfitPlan.day)))


async def same_row(factory, row):
    """The stored row with `row`'s key (day, occasion, bike): `rows()` orders by
    day only, and a job that adds other occasions' rows on that day makes
    `[0]` any of them."""
    async with factory() as session:
        return await session.get(OutfitPlan, (row.day, row.occasion, row.bike))


async def status(factory):
    async with factory() as session:
        row = await session.get(ClosetSetting, "week.last_run")
        return row.value if row else None


async def test_signed_out_is_401(sessionmaker_for_test):
    async with week_client(sessionmaker_for_test, signed_in=False) as client:
        assert (await client.post("/api/closet/jobs/week")).status_code == 401


async def test_not_the_night_before_plan_day_only_writes_status(
    sessionmaker_for_test,
):
    await seed_week(sessionmaker_for_test)
    provider = WeekProvider()
    async with week_client(
        sessionmaker_for_test, provider, today=date(2026, 11, 10)
    ) as client:
        response = await client.post("/api/closet/jobs/week")
    assert response.status_code == 200
    body = response.json()
    assert body["acted"] is False and body["days_full"] == 0
    assert provider.calls == []
    assert await rows(sessionmaker_for_test) == []
    saved = await status(sessionmaker_for_test)
    assert saved is not None
    assert saved["acted"] is False and saved["note"]
    assert set(saved) == {
        "ran_at",
        "acted",
        "days_full",
        "days_rules",
        "replanned",
        "pinned_notes",
        "moved",
        "model",
        "call_failed",
        "note",
    }
    assert saved["call_failed"] is False


async def test_planning_night_makes_one_call_and_stores_the_week_as_full(
    sessionmaker_for_test,
):
    await seed_week(sessionmaker_for_test)
    provider = WeekProvider()
    async with week_client(sessionmaker_for_test, provider) as client:
        response = await client.post("/api/closet/jobs/week")
    assert response.status_code == 200
    assert len(provider.calls) == 1
    prompt, schema, images = provider.calls[0]
    assert images > 0
    assert schema["properties"]["days"]["minItems"] == 7
    for offset in range(7):
        assert iso(offset) in prompt
    body = response.json()
    assert (body["acted"], body["days_full"], body["days_rules"]) == (True, 7, 0)
    assert body["call_failed"] is False
    assert body["model"] == MODEL
    found = await rows(sessionmaker_for_test)
    assert [r.day for r in found] == [START + timedelta(days=n) for n in range(7)]
    for row in found:
        assert row.body["ranked_by"] == "model"
        assert row.body["picked_by"] == "full"
        assert row.body["answered_by"] == MODEL
        assert row.queue_state == OutfitPlanQueue.NONE
        assert row.queue_attempts == 0
    stored = await status(sessionmaker_for_test)
    assert stored is not None
    assert stored["days_full"] == 7


async def test_a_partial_answer_keeps_the_valid_days_and_queues_the_rest(
    sessionmaker_for_test,
):
    await seed_week(sessionmaker_for_test)

    def spoil(answer):
        answer[2]["outfits"] = [{"indices": [999, 998], "reason": "Nonsense."}]
        return answer[:5] + answer[6:]  # day 5 missing from the answer

    provider = WeekProvider(mutate=spoil)
    async with week_client(sessionmaker_for_test, provider) as client:
        body = (await client.post("/api/closet/jobs/week")).json()
    assert (body["days_full"], body["days_rules"]) == (5, 2)
    by_day = {r.day: r for r in await rows(sessionmaker_for_test)}
    for offset in (2, 5):
        row = by_day[START + timedelta(days=offset)]
        assert row.body["picked_by"] == "rules"
        assert row.body["ranked_by"] == "template"
        assert "answered_by" not in row.body
        assert row.queue_state == OutfitPlanQueue.WAITING
        assert row.queue_attempts == 0
    full = [r for r in by_day.values() if r.body["picked_by"] == "full"]
    assert len(full) == 5


@pytest.mark.parametrize(
    "failure",
    [
        ModelUnavailable("Gemini's free tier allows 20 requests per day per model"),
        LLMError("The model did not answer"),
    ],
)
async def test_no_answer_leaves_the_rule_week_queued_with_no_strikes(
    sessionmaker_for_test, failure
):
    await seed_week(sessionmaker_for_test)
    provider = WeekProvider(fail=failure)
    async with week_client(sessionmaker_for_test, provider) as client:
        response = await client.post("/api/closet/jobs/week")
    assert response.status_code == 200
    body = response.json()
    assert (body["acted"], body["days_full"], body["model"]) == (True, 0, None)
    assert body["note"]
    assert body["call_failed"] is True
    found = await rows(sessionmaker_for_test)
    assert len(found) == 7
    for row in found:
        assert row.body["picked_by"] == "rules"
        assert row.queue_state == OutfitPlanQueue.WAITING
        assert row.queue_attempts == 0
    stored = await status(sessionmaker_for_test)
    assert stored is not None
    assert stored["note"] == body["note"]


async def test_no_judgement_model_is_the_rule_week(sessionmaker_for_test):
    await seed_week(sessionmaker_for_test)
    async with week_client(sessionmaker_for_test, judgement=False) as client:
        body = (await client.post("/api/closet/jobs/week")).json()
    assert body["note"] == "No model is configured" and body["days_full"] == 0
    assert len(await rows(sessionmaker_for_test)) == 7


async def pin_day(factory, offset, state=OutfitPlanState.PINNED):
    async with factory() as session:
        row = await session.get(
            OutfitPlan,
            (START + timedelta(days=offset), "office", False),
        )
        if row is None:  # a weekend day
            row = (
                await session.scalars(
                    select(OutfitPlan).where(
                        OutfitPlan.day == START + timedelta(days=offset)
                    )
                )
            ).one()
        row.state = state
        if state == OutfitPlanState.WORN:
            row.body = {
                **row.body,
                "worn_garments": [g["id"] for g in row.body["lead"]["garments"]],
            }
        await session.commit()
        return row.body


async def test_pinned_and_worn_days_are_not_sent_and_not_changed(
    sessionmaker_for_test,
):
    await seed_week(sessionmaker_for_test)
    async with week_client(sessionmaker_for_test, WeekProvider()) as client:
        await client.post("/api/closet/jobs/week")
    pinned = await pin_day(sessionmaker_for_test, 1)
    worn = await pin_day(sessionmaker_for_test, 3, OutfitPlanState.WORN)
    provider = WeekProvider()
    async with week_client(sessionmaker_for_test, provider) as client:
        body = (await client.post("/api/closet/jobs/week")).json()
    prompt, schema, _ = provider.calls[0]
    assert iso(1) not in prompt and iso(3) not in prompt
    assert schema["properties"]["days"]["minItems"] == 5
    assert body["days_full"] == 5
    by_day = {r.day: r for r in await rows(sessionmaker_for_test)}
    assert by_day[START + timedelta(days=1)].state == OutfitPlanState.PINNED
    assert by_day[START + timedelta(days=1)].body == pinned
    assert by_day[START + timedelta(days=3)].state == OutfitPlanState.WORN
    assert by_day[START + timedelta(days=3)].body == worn


async def test_a_day_pinned_during_the_call_is_kept(sessionmaker_for_test):
    factory = sessionmaker_for_test
    await seed_week(factory)
    seen: dict = {}

    async def pin_meanwhile():
        async with factory() as session:
            row = (
                await session.scalars(select(OutfitPlan).where(OutfitPlan.day == START))
            ).one()
            seen["body"] = row.body
            row.state = OutfitPlanState.PINNED
            await session.commit()

    provider = WeekProvider(during=pin_meanwhile)
    async with week_client(factory, provider) as client:
        body = (await client.post("/api/closet/jobs/week")).json()
    assert body["days_full"] == 6
    assert "pinned or worn during the call" in body["note"]
    first = (await rows(factory))[0]
    assert first.state == OutfitPlanState.PINNED
    assert first.body == seen["body"] and first.body["picked_by"] == "rules"


async def test_a_plan_day_other_than_sunday(sessionmaker_for_test):
    await seed_week(sessionmaker_for_test)
    async with sessionmaker_for_test() as session:
        session.add(ClosetProfile(id=1, plan_day=2))  # Wednesday
        await session.commit()
    provider = WeekProvider()
    async with week_client(
        sessionmaker_for_test,
        provider,
        today=date(2026, 11, 10),  # Tuesday
    ) as client:
        body = (await client.post("/api/closet/jobs/week")).json()
    assert body["acted"] is True and body["days_full"] == 7
    found = await rows(sessionmaker_for_test)
    assert found[0].day == date(2026, 11, 11)  # the Wednesday starts the week
    async with week_client(sessionmaker_for_test, WeekProvider()) as client:
        assert (await client.post("/api/closet/jobs/week")).json()["acted"] is False


async def test_the_nightly_plan_job_marks_its_plans_quick(sessionmaker_for_test):
    await seed(sessionmaker_for_test)
    quick = FakeProvider(
        choose(
            (
                ["wool coat", "grey sweater", "navy oxford", "chinos", "brown boots"],
                "Warm.",
            )
        ),
        None,
        None,
        None,
    )
    async with week_client(sessionmaker_for_test, quick=quick) as client:
        assert (await client.post("/api/closet/jobs/plan")).status_code == 200
    model_rows = [
        r for r in await rows(sessionmaker_for_test) if r.body["ranked_by"] == "model"
    ]
    assert model_rows and all(r.body["picked_by"] == "quick" for r in model_rows)
    template_rows = [
        r for r in await rows(sessionmaker_for_test) if r.body["ranked_by"] != "model"
    ]
    assert all(r.body["picked_by"] == "rules" for r in template_rows)


async def test_a_quick_plan_records_the_model_that_answered(sessionmaker_for_test):
    await seed(sessionmaker_for_test)

    class Gemini(GeminiProvider):
        def __init__(self):
            self.calls = 0

        async def complete_json(self, prompt, schema, images=None, *, trace=None, **_):
            assert trace is not None
            trace.answered_by = MODEL
            return choose(
                (
                    [
                        "wool coat",
                        "grey sweater",
                        "navy oxford",
                        "chinos",
                        "brown boots",
                    ],
                    "Warm.",
                )
            )(prompt)

    async with week_client(sessionmaker_for_test, quick=Gemini()) as client:
        await client.post("/api/closet/jobs/plan")
    first = next(
        r for r in await rows(sessionmaker_for_test) if r.body["ranked_by"] == "model"
    )
    assert first.body["picked_by"] == "quick" and first.body["answered_by"] == MODEL


async def test_the_nightly_plan_keeps_the_weeks_full_pick_for_tomorrow(
    sessionmaker_for_test,
):
    await seed_week(sessionmaker_for_test)
    week = WeekProvider()
    quick = FakeProvider()
    async with week_client(sessionmaker_for_test, week, quick=quick) as client:
        assert (await client.post("/api/closet/jobs/week")).status_code == 200
        before = (await rows(sessionmaker_for_test))[0]
        assert before.body["picked_by"] == "full"
        outfit = before.body["lead"]["garments"]
        planned_at = before.planned_at
        summary = (await client.post("/api/closet/jobs/plan")).json()
    after = await same_row(sessionmaker_for_test, before)
    # Other occasions' rows share the day, which is why `same_row` reads by key.
    assert sum(r.day == START for r in await rows(sessionmaker_for_test)) > 1
    assert after.day == START
    assert after.body["picked_by"] == "full"
    assert after.body["lead"]["garments"] == outfit
    assert after.planned_at == planned_at
    # Counted as planned, and the plan job asked the model for every chip but
    # that one.
    kept = [p for p in summary["plans"] if p["occasion"] == after.occasion]
    assert [p["ranked_by"] for p in kept] == ["model"]
    assert len(quick.calls) == len(summary["plans"]) - 1


async def test_try_now_and_the_drain_leave_a_full_row_alone(sessionmaker_for_test):
    await seed_week(sessionmaker_for_test)
    week = WeekProvider()
    quick = FakeProvider()
    async with week_client(sessionmaker_for_test, week, quick=quick) as client:
        await client.post("/api/closet/jobs/week")
        before = (await rows(sessionmaker_for_test))[0]
        target = {"day": START.isoformat(), "occasion": before.occasion, "bike": False}
        # The target is drained first only when it is waiting; a full row is not.
        await client.post("/api/closet/plans/queue/run", json=target)
    after = await same_row(sessionmaker_for_test, before)
    assert after.body == before.body
    assert quick.calls == []


# --- the weather moved (#561) ---------------------------------------------


MONDAY = date(2026, 11, 16)  # tomorrow is Tuesday: day 2 of the planned week
NORMALS = (25, 52)  # November: what a day with no forecast is planned on


def sentence_of(row):
    return row.body["weather"]["sentence"]


async def seed_forecast(factory, offset, low, high, hours=range(7, 19)):
    """Replace the cached hours of day `offset` of the planned week: every
    hour in `hours` at the mean, 7 am at `low` and 2 pm at `high`."""
    day = START + timedelta(days=offset)
    mean = (low + high) // 2
    temps = dict.fromkeys(hours, mean)
    if 7 in temps:
        temps[7] = low
    if 14 in temps:
        temps[14] = high
    first, last = weather.day_window(day)
    async with factory() as session:
        await session.execute(
            delete(WeatherHour).where(
                WeatherHour.starts_at >= first, WeatherHour.starts_at < last
            )
        )
        session.add_all(
            WeatherHour(
                gridpoint="BOU",
                starts_at=first + timedelta(hours=at),
                temp_f=temp,
                precip_pct=0,
                wind_mph=3,
                short="Sunny",
            )
            for at, temp in temps.items()
        )
        await session.commit()


async def plan_the_week(factory, forecasts=None):
    """The planning night, on the rule week and a fake judgement model, with
    `forecasts` ({offset: (low, high)}) cached first."""
    await seed_week(factory)
    for offset, (low, high) in (forecasts or {}).items():
        await seed_forecast(factory, offset, low, high)
    async with week_client(factory, WeekProvider()) as client:
        body = (await client.post("/api/closet/jobs/week")).json()
    assert body["days_full"] == 7
    return {r.day: r for r in await rows(factory)}


async def night(factory, provider, today=MONDAY):
    async with week_client(factory, provider, today=today) as client:
        return (await client.post("/api/closet/jobs/week")).json()


def bodies(found):
    return {r.day: r.body for r in found}


@pytest.mark.parametrize(
    "moved_to",
    [
        (20, 30),  # the top and the bottom want a step more
        (63, 80),  # the coat and the mid layer come off
    ],
)
async def test_a_moved_day_is_replanned_and_a_quiet_one_is_not(
    sessionmaker_for_test, moved_to
):
    factory = sessionmaker_for_test
    first = await plan_the_week(factory)
    assert {sentence_of(r)[:11] for r in first.values()} == {"No forecast"}
    await seed_forecast(factory, 2, *moved_to)
    await seed_forecast(factory, 3, 27, 50)  # a forecast a little off normals
    before = bodies(await rows(factory))
    provider = WeekProvider()
    body = await night(factory, provider)
    assert len(provider.calls) == 1
    prompt, schema, _ = provider.calls[0]
    assert iso(2) in prompt and iso(3) not in prompt and iso(4) not in prompt
    assert schema["properties"]["days"]["minItems"] == 1
    assert (body["acted"], body["replanned"], body["pinned_notes"]) == (False, 1, 0)
    assert (body["days_full"], body["days_rules"], body["note"]) == (0, 0, None)
    after = bodies(await rows(factory))
    moved = START + timedelta(days=2)
    assert after[moved] != before[moved]
    assert after[moved]["picked_by"] == "full" and after[moved]["answered_by"] == MODEL
    assert after[moved]["weather"]["forecast"] is True
    assert (after[moved]["weather"]["low"], after[moved]["weather"]["high"]) == (
        moved_to
    )
    assert {d: b for d, b in after.items() if d != moved} == {
        d: b for d, b in before.items() if d != moved
    }
    saved = await status(factory)
    assert saved is not None
    assert (saved["replanned"], saved["pinned_notes"]) == (1, 0)


async def test_every_moved_day_goes_in_one_call(sessionmaker_for_test):
    factory = sessionmaker_for_test
    await plan_the_week(factory)
    for offset in (2, 4, 5):
        await seed_forecast(factory, offset, 20, 30)
    provider = WeekProvider()
    body = await night(factory, provider)
    assert len(provider.calls) == 1
    prompt, schema, _ = provider.calls[0]
    assert all(iso(n) in prompt for n in (2, 4, 5)) and iso(3) not in prompt
    assert schema["properties"]["days"]["minItems"] == 3
    assert body["replanned"] == 3


async def test_a_small_drift_is_not_replanned(sessionmaker_for_test):
    factory = sessionmaker_for_test
    await plan_the_week(factory, dict.fromkeys(range(7), (45, 62)))
    for offset in range(2, 7):  # warmer, colder, across the lines' neighbours
        await seed_forecast(factory, offset, 45 + 3 - 6 * (offset % 2), 62 - 3)
    before = bodies(await rows(factory))
    provider = WeekProvider()
    body = await night(factory, provider)
    assert provider.calls == []
    assert (body["replanned"], body["pinned_notes"]) == (0, 0)
    assert body["note"] == "Not the night before the planning day"
    assert bodies(await rows(factory)) == before


async def test_a_day_with_only_evening_hours_is_planned_on_normals(
    sessionmaker_for_test,
):
    factory = sessionmaker_for_test
    await seed_week(factory)
    await seed_forecast(factory, 2, 20, 30, hours=range(15, 22))
    async with week_client(factory, WeekProvider()) as client:
        await client.post("/api/closet/jobs/week")
    row = {r.day: r for r in await rows(factory)}[START + timedelta(days=2)]
    assert row.body["weather"]["forecast"] is False
    assert sentence_of(row).startswith("No forecast yet")
    assert (row.body["weather"]["low"], row.body["weather"]["high"]) == NORMALS
    # Still partial the next night: nothing moved. Whole day: it did.
    provider = WeekProvider()
    assert (await night(factory, provider))["replanned"] == 0
    await seed_forecast(factory, 2, 20, 30)
    assert (await night(factory, provider))["replanned"] == 1
    assert len(provider.calls) == 1


async def test_a_failed_replan_keeps_each_days_plan_and_strikes_nothing(
    sessionmaker_for_test,
):
    factory = sessionmaker_for_test
    await plan_the_week(factory)
    await seed_forecast(factory, 2, 20, 30)
    await seed_forecast(factory, 4, 20, 30)
    before = await rows(factory)
    provider = WeekProvider(fail=ModelUnavailable("Gemini's free tier allows 20"))
    body = await night(factory, provider)
    assert len(provider.calls) == 1
    assert (body["replanned"], body["call_failed"], body["model"]) == (0, True, None)
    assert body["note"]
    after = await rows(factory)
    assert bodies(after) == bodies(before)
    for row in after:
        assert row.body["picked_by"] == "full"
        assert row.queue_state == OutfitPlanQueue.NONE and row.queue_attempts == 0
    # the next night asks again: the stored read is still the old one
    retry = WeekProvider()
    assert (await night(factory, retry))["replanned"] == 2


async def test_no_judgement_model_leaves_the_plans(sessionmaker_for_test):
    factory = sessionmaker_for_test
    await plan_the_week(factory)
    await seed_forecast(factory, 2, 20, 30)
    before = bodies(await rows(factory))
    async with week_client(factory, judgement=False, today=MONDAY) as client:
        body = (await client.post("/api/closet/jobs/week")).json()
    assert (body["replanned"], body["note"]) == (0, "No model is configured")
    assert bodies(await rows(factory)) == before


async def test_a_plan_without_a_stored_read_is_not_compared(sessionmaker_for_test):
    factory = sessionmaker_for_test
    await plan_the_week(factory)
    async with factory() as session:
        for offset, weather_value in ((2, None), (3, {"low": "cold"}), (4, 7)):
            row = (
                await session.scalars(
                    select(OutfitPlan).where(
                        OutfitPlan.day == START + timedelta(days=offset)
                    )
                )
            ).one()
            body = dict(row.body)
            if weather_value is None:
                body.pop("weather")
            else:
                body["weather"] = weather_value
            row.body = body
        await session.commit()
    for offset in (2, 3, 4):
        await seed_forecast(factory, offset, 20, 30)
    provider = WeekProvider()
    body = await night(factory, provider)
    assert provider.calls == []
    assert (body["replanned"], body["pinned_notes"]) == (0, 0)


async def weather_notes(factory, offset):
    row = {r.day: r for r in await rows(factory)}[START + timedelta(days=offset)]
    return row, [
        n for n in row.body.get("notes", []) if n.endswith("than when you pinned this")
    ]


async def test_a_pinned_day_gets_a_note_and_is_not_changed(sessionmaker_for_test):
    factory = sessionmaker_for_test
    await plan_the_week(factory)
    pinned = await pin_day(factory, 3)
    worn = await pin_day(factory, 4, OutfitPlanState.WORN)
    for offset in (3, 4):
        await seed_forecast(factory, offset, 10, 20)
    provider = WeekProvider()
    body = await night(factory, provider)
    assert provider.calls == []
    assert (body["replanned"], body["pinned_notes"]) == (0, 1)
    row, notes = await weather_notes(factory, 3)
    assert notes == ["32 degrees colder than when you pinned this"]
    assert row.state == OutfitPlanState.PINNED
    assert {k: v for k, v in row.body.items() if k != "notes"} == pinned
    worn_row, worn_notes = await weather_notes(factory, 4)
    assert worn_row.body == worn and worn_notes == []
    stored = await status(factory)
    assert stored is not None
    assert stored["pinned_notes"] == 1


async def test_a_newer_weather_note_replaces_the_older_and_a_warmer_day_says_so(
    sessionmaker_for_test,
):
    factory = sessionmaker_for_test
    await plan_the_week(factory)
    await pin_day(factory, 3)
    await seed_forecast(factory, 3, 20, 38)
    await night(factory, WeekProvider())
    assert (await weather_notes(factory, 3))[1] == [
        "14 degrees colder than when you pinned this"
    ]
    await seed_forecast(factory, 3, 20, 71)
    await night(factory, WeekProvider())
    assert (await weather_notes(factory, 3))[1] == [
        "19 degrees warmer than when you pinned this"
    ]
    await seed_forecast(factory, 3, 26, 52)  # back to what it was pinned on
    body = await night(factory, WeekProvider())
    row, notes = await weather_notes(factory, 3)
    assert notes == [] and "notes" not in row.body and body["pinned_notes"] == 0


async def test_the_planning_night_keeps_a_pinned_days_weather_note(
    sessionmaker_for_test,
):
    factory = sessionmaker_for_test
    await plan_the_week(factory)
    await pin_day(factory, 3)
    await seed_forecast(factory, 3, 10, 20)
    await night(factory, WeekProvider())
    note = (await weather_notes(factory, 3))[1]
    assert note == ["32 degrees colder than when you pinned this"]
    provider = WeekProvider()
    body = await night(factory, provider, today=SATURDAY)  # the week again
    assert body["acted"] is True and body["pinned_notes"] == 1
    assert iso(3) not in provider.calls[0][0]
    row, notes = await weather_notes(factory, 3)
    assert notes == note and row.state == OutfitPlanState.PINNED
    assert row.body["notes"].count(note[0]) == 1


async def test_swapping_a_pinned_day_keeps_its_weather_note(sessionmaker_for_test):
    factory = sessionmaker_for_test
    await plan_the_week(factory)
    await pin_day(factory, 3)
    await seed_forecast(factory, 3, 10, 20)
    await night(factory, WeekProvider())
    row, note = await weather_notes(factory, 3)
    current = next(g["id"] for g in row.body["lead"]["garments"] if g["slot"] == "top")
    async with factory() as session:
        other = (
            await session.scalars(
                select(Garment.id).where(
                    Garment.category == GarmentCategory.TOP,
                    Garment.id != uuid.UUID(current),
                )
            )
        ).first()
    async with week_client(factory, WeekProvider(), today=SATURDAY) as client:
        swapped = await client.post(
            f"/api/closet/plans/{(START + timedelta(days=3)).isoformat()}/swap",
            json={"slot": "top", "garment_id": str(other)},
        )
    assert swapped.status_code == 200
    row, kept = await weather_notes(factory, 3)
    assert row.body["lead"]["swapped"] is True and kept == note


# --- review fixes (#561) ---------------------------------------------------


class NamedTopProvider(WeekProvider):
    """The week answer with every top swapped for the garment whose subtype is
    `top_name` (the prompt shows the subtype), when `top_name` is listed."""

    def __init__(self, top_name, **kwargs):
        super().__init__(**kwargs)
        self.top_name = top_name

    async def complete_json(self, prompt, schema, images=None, **kwargs):
        answer = await super().complete_json(prompt, schema, images, **kwargs)
        garments = {
            int(m.group(1)): (m.group(2), m.group(3))
            for m in re.finditer(r"^(\d+)\. (\w+): (.*)$", prompt, re.MULTILINE)
        }
        target = next(
            (
                n
                for n, (slot, text) in garments.items()
                if slot == "top" and text.startswith(self.top_name)
            ),
            None,
        )
        assert target is not None
        for day in answer["days"]:
            for outfit in day["outfits"]:
                outfit["indices"] = [
                    target if garments[i][0] == "top" else i for i in outfit["indices"]
                ]
        return answer


async def name_tops(factory):
    """Show each top's name as its subtype, so the prompt can tell them apart."""
    async with factory() as session:
        for garment in await session.scalars(
            select(Garment).where(Garment.category == GarmentCategory.TOP)
        ):
            garment.subtype = garment.name
        await session.commit()


async def top_names(factory):
    async with factory() as session:
        names = {str(g.id): g.name for g in await session.scalars(select(Garment))}
    return {
        r.day: next(
            names[g["id"]] for g in r.body["lead"]["garments"] if g["slot"] == "top"
        )
        for r in await rows(factory)
    }


async def test_a_replanned_day_that_takes_a_later_top_moves_that_day_on(
    sessionmaker_for_test,
):
    factory = sessionmaker_for_test
    await seed_week(factory)
    await name_tops(factory)
    async with week_client(factory, WeekProvider()) as client:
        await client.post("/api/closet/jobs/week")
    before = await top_names(factory)
    wednesday, thursday = START + timedelta(days=2), START + timedelta(days=3)
    await seed_forecast(factory, 2, 20, 30)
    held: list[int] = []

    async def open_transactions():
        async with factory() as session:
            held.append(
                (
                    await session.execute(
                        text(
                            "select count(*) from pg_stat_activity where "
                            "datname = current_database() and pid <> "
                            "pg_backend_pid() and state like 'idle in transaction%'"
                        )
                    )
                ).scalar_one()
            )

    provider = NamedTopProvider(before[thursday], during=open_transactions)
    body = await night(factory, provider)
    assert held == [0]
    assert body["replanned"] == 1
    after = await top_names(factory)
    assert after[wednesday] == before[thursday]
    assert after[thursday] != before[thursday]
    days = [d for d in sorted(after) if d > MONDAY]  # the past is not re-planned
    for i, first in enumerate(days):
        for second in days[i + 1 :]:
            if (second - first).days <= 5:
                assert after[first] != after[second], (first, second)
    # Only the moved day is the model's: the day moved on is a rule pick.
    found = {r.day: r for r in await rows(factory)}
    assert found[wednesday].body["picked_by"] == "full"
    assert found[thursday].body["picked_by"] != "full"


async def test_unpinning_a_day_clears_its_weather_note(sessionmaker_for_test):
    factory = sessionmaker_for_test
    await plan_the_week(factory)
    await pin_day(factory, 3)
    await seed_forecast(factory, 3, 10, 20)
    await night(factory, WeekProvider())
    assert (await weather_notes(factory, 3))[1]
    async with week_client(factory, WeekProvider()) as client:
        response = await client.post(
            f"/api/closet/plans/{(START + timedelta(days=3)).isoformat()}/pin",
            json={"pinned": False},
        )
    assert response.status_code == 200
    row, notes = await weather_notes(factory, 3)
    assert row.state == OutfitPlanState.PROJECTED
    assert notes == [] and "notes" not in row.body


async def test_the_nightly_check_clears_a_weather_note_off_a_projected_day(
    sessionmaker_for_test,
):
    factory = sessionmaker_for_test
    await plan_the_week(factory)
    async with factory() as session:
        row = await session.get(
            OutfitPlan, (START + timedelta(days=3), "office", False)
        )
        row.body = {
            **row.body,
            "notes": ["Top repeats", "9 degrees colder than when you pinned this"],
        }
        await session.commit()
    await night(factory, WeekProvider())
    row, notes = await weather_notes(factory, 3)
    assert notes == [] and row.body["notes"] == ["Top repeats"]


async def test_a_night_with_pinned_notes_only_reads_that_alone(
    sessionmaker_for_test,
):
    factory = sessionmaker_for_test
    await plan_the_week(factory)
    await pin_day(factory, 3)
    await seed_forecast(factory, 3, 10, 20)
    body = await night(factory, WeekProvider())
    assert (body["pinned_notes"], body["moved"], body["note"]) == (1, 0, None)
    stored = await status(factory)
    assert stored is not None
    assert stored["note"] is None


async def test_moves_that_did_not_hold_up_are_counted_as_moved(sessionmaker_for_test):
    factory = sessionmaker_for_test
    await plan_the_week(factory)
    await seed_forecast(factory, 2, 20, 30)
    provider = WeekProvider(mutate=lambda days: [])
    body = await night(factory, provider)
    assert (body["moved"], body["replanned"]) == (1, 0)
    assert body["note"]
