"""The weekly baseline job (#560): `POST /api/closet/jobs/week`, with a fake
judgement model. The rule week is the base, one call upgrades it."""

import re
from contextlib import asynccontextmanager
from datetime import date, timedelta

import pytest
from fastapi import FastAPI
from httpx2 import ASGITransport, AsyncClient
from sqlalchemy import select
from starlette.middleware.sessions import SessionMiddleware

from closet_today_routes import create_closet_today_router
from llm import GeminiProvider, LLMError, ModelUnavailable
from models import (
    ClosetProfile,
    ClosetSetting,
    OutfitPlan,
    OutfitPlanQueue,
    OutfitPlanState,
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
        return list(
            (await session.scalars(select(OutfitPlan).order_by(OutfitPlan.day)))
        )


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
    assert saved["acted"] is False and saved["note"]
    assert set(saved) == {
        "ran_at",
        "acted",
        "days_full",
        "days_rules",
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
    assert (await status(sessionmaker_for_test))["days_full"] == 7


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
    assert (await status(sessionmaker_for_test))["note"] == body["note"]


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
    after = (await rows(sessionmaker_for_test))[0]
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
    after = (await rows(sessionmaker_for_test))[0]
    assert after.body == before.body
    assert quick.calls == []
