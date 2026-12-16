"""The plan queue (#558): rows stored without a model answer wait, and the
drain gives them one model call each, nightly or from the button."""

from __future__ import annotations

import asyncio
from datetime import timedelta

import pytest
from fastapi import FastAPI
from httpx2 import ASGITransport, AsyncClient
from sqlalchemy import select
from starlette.middleware.sessions import SessionMiddleware

from closet import today_routes as closet_today_routes
from closet.today_routes import create_closet_today_router
from llm import LLMError
from models import (
    ClosetDayOverride,
    ClosetSetting,
    OutfitPlan,
    OutfitPlanQueue,
    OutfitPlanState,
)
from tests.test_closet_today import (
    DAY,
    FakeProvider,
    client_for,
    daily_quota,
    numbers,
)
from tests.test_closet_week import TOPS, pin, plan_week, seed_week, tops_of

pytestmark = pytest.mark.asyncio

FAIL = LLMError("The model did not answer")


def pick_any(prompt):
    """A model answer from whatever the prompt lists: the first of each slot."""
    index = numbers(prompt)

    def first(*names):
        return next(index[n] for n in names if n in index)

    lead = [
        first("wool coat"),
        first("grey sweater"),
        first(*TOPS),
        first("chinos", "grey trousers"),
        first("brown boots", "sneakers"),
    ]
    return {"outfits": [{"indices": lead, "reason": "Fits the day."}]}


def answers(*items, then=pick_any, extra=40):
    """`items`, then `pick_any` for as long as the test needs."""
    return FakeProvider(*items, *([then] * extra))


async def rows(factory):
    async with factory() as session:
        found = await session.scalars(select(OutfitPlan).order_by(OutfitPlan.day))
        return list(found)


async def week(factory, start, days):
    async with client_for(factory, no_model=True) as client:
        assert (await plan_week(client, start, days)).status_code == 200


async def drain(factory, provider):
    async with client_for(factory, provider) as client:
        return await client.post("/api/closet/plans/queue/run")


async def test_week_rows_arrive_waiting_and_the_drain_ranks_them(
    sessionmaker_for_test,
):
    await seed_week(sessionmaker_for_test)
    await week(sessionmaker_for_test, 0, 3)
    found = await rows(sessionmaker_for_test)
    assert [r.queue_state for r in found] == [OutfitPlanQueue.WAITING] * 3
    provider = answers()
    results = [await drain(sessionmaker_for_test, provider) for _ in range(3)]
    assert [r.json() for r in results] == [
        {"ranked": 1, "struck": 0, "failed": 0, "waiting": 2, "moved": []},
        {"ranked": 1, "struck": 0, "failed": 0, "waiting": 1, "moved": []},
        {"ranked": 1, "struck": 0, "failed": 0, "waiting": 0, "moved": []},
    ]
    found = await rows(sessionmaker_for_test)
    assert [r.body["ranked_by"] for r in found] == ["model"] * 3
    assert [r.queue_state for r in found] == [OutfitPlanQueue.NONE] * 3
    assert [r.queue_attempts for r in found] == [0, 0, 0]
    assert len(provider.calls) == 3


async def test_a_failed_call_is_retried_on_the_next_run(sessionmaker_for_test):
    await seed_week(sessionmaker_for_test)
    await week(sessionmaker_for_test, 0, 1)
    before = (await rows(sessionmaker_for_test))[0].body
    provider = answers(FAIL)
    first = await drain(sessionmaker_for_test, provider)
    (row,) = await rows(sessionmaker_for_test)
    assert first.json() == {
        "ranked": 0,
        "struck": 1,
        "failed": 0,
        "waiting": 1,
        "moved": [],
    }
    assert row.queue_state == OutfitPlanQueue.WAITING and row.queue_attempts == 1
    assert row.queue_note == "The model did not answer"
    assert row.body == before  # the picks stay on screen
    second = await drain(sessionmaker_for_test, provider)
    (row,) = await rows(sessionmaker_for_test)
    assert second.json()["ranked"] == 1
    assert row.queue_state == OutfitPlanQueue.NONE and row.queue_attempts == 0
    assert row.queue_note is None


async def test_the_third_failure_sets_failed_and_says_so(sessionmaker_for_test):
    await seed_week(sessionmaker_for_test)
    await week(sessionmaker_for_test, 0, 1)
    provider = answers(FAIL, FAIL, FAIL)
    runs = [await drain(sessionmaker_for_test, provider) for _ in range(3)]
    assert runs[2].json() == {
        "ranked": 0,
        "struck": 1,
        "failed": 1,
        "waiting": 0,
        "moved": [],
    }
    (row,) = await rows(sessionmaker_for_test)
    assert row.queue_state == OutfitPlanQueue.FAILED and row.queue_attempts == 3
    assert row.queue_note == "The model did not answer"  # the cause alone
    async with client_for(sessionmaker_for_test, provider) as client:
        today = (await client.get("/api/closet/today?stored_only=true")).json()
        again = await client.post("/api/closet/plans/queue/run")
    assert today["queue_state"] == "failed"
    assert today["queue_note"] == "The model did not answer"
    assert again.json()["waiting"] == 0
    assert len(provider.calls) == 3  # a failed row is not asked again


async def test_storing_again_keeps_strikes_and_never_clears_failed(
    sessionmaker_for_test,
):
    await seed_week(sessionmaker_for_test)
    await week(sessionmaker_for_test, 0, 2)
    provider = answers(FAIL, FAIL, FAIL, FAIL)
    for _ in range(3):
        await drain(sessionmaker_for_test, provider)
    first, second = await rows(sessionmaker_for_test)
    assert first.queue_state == OutfitPlanQueue.FAILED
    await week(sessionmaker_for_test, 0, 2)  # another template store
    first, second = await rows(sessionmaker_for_test)
    assert first.queue_state == OutfitPlanQueue.FAILED and first.queue_attempts == 3
    assert second.queue_state == OutfitPlanQueue.WAITING


async def test_a_row_is_tried_once_per_run(sessionmaker_for_test):
    await seed_week(sessionmaker_for_test)
    await week(sessionmaker_for_test, 2, 2)
    # Tomorrow's two chips are ranked; each queued row then gets exactly one
    # call though the budget (4) allows more.
    provider = FakeProvider(pick_any, pick_any, *[FAIL] * 20)
    async with client_for(sessionmaker_for_test, provider) as client:
        summary = (await client.post("/api/closet/jobs/plan")).json()
    assert len(provider.calls) == 2 + 2
    assert summary["queue"] == {
        "ranked": 0,
        "struck": 2,
        "failed": 0,
        "waiting": 2,
        "skipped": None,
    }
    queued = [
        r for r in await rows(sessionmaker_for_test) if r.day >= DAY + timedelta(days=2)
    ]
    assert [r.queue_attempts for r in queued] == [1, 1]


async def test_a_quota_error_stops_the_run_with_no_strike(sessionmaker_for_test):
    await seed_week(sessionmaker_for_test)
    await week(sessionmaker_for_test, 2, 3)
    provider = FakeProvider(pick_any, pick_any, *[daily_quota()] * 20)
    async with client_for(sessionmaker_for_test, provider) as client:
        summary = (await client.post("/api/closet/jobs/plan")).json()
    assert len(provider.calls) == 2 + 1  # two chips, then the first row only
    assert summary["queue"] == {
        "ranked": 0,
        "struck": 0,
        "failed": 0,
        "waiting": 3,
        "skipped": None,
    }
    queued = [
        r for r in await rows(sessionmaker_for_test) if r.day >= DAY + timedelta(days=2)
    ]
    assert [r.queue_attempts for r in queued] == [0, 0, 0]
    assert {r.queue_state for r in queued} == {OutfitPlanQueue.WAITING}
    assert "quota" in queued[0].queue_note  # the reason, for Today


@pytest.mark.parametrize(
    "error",
    [
        LLMError("Gemini is overloaded (503); try again"),
        LLMError("Gemini rate limit reached (429)"),
        LLMError("Gemini returned HTTP 502"),
        LLMError("Gemini request failed: boom"),
        LLMError("The model did not answer in time (run deadline)"),
    ],
)
async def test_an_outage_is_no_strike_and_stops_the_run(sessionmaker_for_test, error):
    await seed_week(sessionmaker_for_test)
    await week(sessionmaker_for_test, 0, 3)
    provider = FakeProvider(error, *[pick_any] * 20)
    result = await drain(sessionmaker_for_test, provider)
    assert result.json() == {
        "ranked": 0,
        "struck": 0,
        "failed": 0,
        "waiting": 3,
        "moved": [],
    }
    found = await rows(sessionmaker_for_test)
    assert [r.queue_attempts for r in found] == [0, 0, 0]
    assert {r.queue_state for r in found} == {OutfitPlanQueue.WAITING}
    assert len(provider.calls) == 1


async def test_the_deadline_cutoff_is_no_strike(sessionmaker_for_test, monkeypatch):
    await seed_week(sessionmaker_for_test)
    await week(sessionmaker_for_test, 2, 2)
    # The run has a short deadline: the drain's call is cut off by wait_for.
    monkeypatch.setattr(closet_today_routes, "JOB_DEADLINE_S", 1.5)
    monkeypatch.setattr(closet_today_routes, "MIN_CALL_SECONDS", 0.05)

    class Slow(FakeProvider):
        async def complete_json(self, *args, **kwargs):
            if len(self.calls) >= 2:  # the two chips answer; the drain does not
                await asyncio.sleep(10)
            return await super().complete_json(*args, **kwargs)

    provider = Slow(*[pick_any] * 40)
    async with client_for(sessionmaker_for_test, provider) as client:
        summary = (await client.post("/api/closet/jobs/plan")).json()
    assert len(provider.calls) == 2  # the cut-off call never recorded
    assert summary["queue"]["struck"] == 0 and summary["queue"]["waiting"] == 2
    queued = [
        r for r in await rows(sessionmaker_for_test) if r.day >= DAY + timedelta(days=2)
    ]
    assert [r.queue_attempts for r in queued] == [0, 0]
    assert {r.queue_state for r in queued} == {OutfitPlanQueue.WAITING}


async def test_an_unreadable_answer_is_a_strike(sessionmaker_for_test):
    await seed_week(sessionmaker_for_test)
    await week(sessionmaker_for_test, 0, 1)

    def broken(prompt):
        raise ValueError("not json")

    provider = answers(broken, broken, broken)
    runs = [await drain(sessionmaker_for_test, provider) for _ in range(3)]
    assert runs[0].json() == {
        "ranked": 0,
        "struck": 1,
        "failed": 0,
        "waiting": 1,
        "moved": [],
    }
    assert runs[2].json() == {
        "ranked": 0,
        "struck": 1,
        "failed": 1,
        "waiting": 0,
        "moved": [],
    }
    (row,) = await rows(sessionmaker_for_test)
    assert row.queue_state == OutfitPlanQueue.FAILED and row.queue_attempts == 3
    assert row.queue_note == "The model’s answer couldn’t be read (ValueError)"


async def test_pinned_and_worn_rows_never_queue(sessionmaker_for_test):
    await seed_week(sessionmaker_for_test)
    await week(sessionmaker_for_test, 0, 3)
    async with sessionmaker_for_test() as session:
        pinned, worn, _ = (
            await session.scalars(select(OutfitPlan).order_by(OutfitPlan.day))
        ).all()
        pinned.state = OutfitPlanState.PINNED
        worn.state = OutfitPlanState.WORN
        # Even a stale `waiting` on them is not drained.
        await session.commit()
    provider = answers()
    result = await drain(sessionmaker_for_test, provider)
    assert result.json()["ranked"] == 1
    assert len(provider.calls) == 1
    found = await rows(sessionmaker_for_test)
    assert found[0].body["ranked_by"] == "template"
    assert found[1].body["ranked_by"] == "template"
    assert found[2].body["ranked_by"] == "model"
    # A week plan over them keeps them and queues nothing for them.
    await week(sessionmaker_for_test, 0, 3)
    found = await rows(sessionmaker_for_test)
    assert [r.state for r in found[:2]] == [
        OutfitPlanState.PINNED,
        OutfitPlanState.WORN,
    ]


async def test_a_model_plan_stored_for_today_does_not_wait(sessionmaker_for_test):
    await seed_week(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test, answers()) as client:
        plan = (await client.get("/api/closet/today")).json()
    assert plan["plan"]["ranked_by"] == "model"
    assert plan["queue_state"] == "none" and plan["queue_note"] is None
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        again = await client.post("/api/closet/plan", json={"occasion": "weekend"})
    assert again.json()["plan"]["ranked_by"] == "template"
    assert again.json()["queue_state"] == "waiting"


async def test_a_crashed_running_row_resets_and_is_drained(sessionmaker_for_test):
    await seed_week(sessionmaker_for_test)
    await week(sessionmaker_for_test, 0, 1)
    async with sessionmaker_for_test() as session:
        row = (await session.scalars(select(OutfitPlan))).one()
        row.queue_state = OutfitPlanQueue.RUNNING
        await session.commit()
    result = await drain(sessionmaker_for_test, answers())
    (row,) = await rows(sessionmaker_for_test)
    assert result.json()["ranked"] == 1
    assert row.queue_state == OutfitPlanQueue.NONE


async def test_the_budget_limits_the_calls(sessionmaker_for_test):
    await seed_week(sessionmaker_for_test)
    await week(sessionmaker_for_test, 2, 6)
    provider = answers()
    async with client_for(sessionmaker_for_test, provider) as client:
        summary = (await client.post("/api/closet/jobs/plan")).json()
    chips = len(summary["plans"])
    assert len(provider.calls) == chips + 4  # plan_budget defaults to 4
    assert summary["queue"]["ranked"] == 4 and summary["queue"]["waiting"] == 2


async def test_the_button_is_409_under_the_lock(sessionmaker_for_test):
    await seed_week(sessionmaker_for_test)
    lock = asyncio.Lock()
    app = FastAPI()
    app.include_router(
        create_closet_today_router(
            sessionmaker_for_test,
            provider_factory=lambda: answers(),
            lock=lock,
            today=lambda: DAY,
        )
    )

    @app.middleware("http")
    async def _sign_in(request, call_next):
        request.session["user"] = {"sub": "1", "email": "admin@example.com"}
        return await call_next(request)

    app.add_middleware(SessionMiddleware, secret_key="test-secret", https_only=False)
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://testserver"
    ) as client:
        async with lock:
            busy = await client.post("/api/closet/plans/queue/run")
        free = await client.post("/api/closet/plans/queue/run")
    assert busy.status_code == 409
    assert free.status_code == 200
    assert free.json() == {
        "ranked": 0,
        "struck": 0,
        "failed": 0,
        "waiting": 0,
        "moved": [],
    }


async def test_the_button_is_401_signed_out(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test, signed_in=False) as client:
        assert (await client.post("/api/closet/plans/queue/run")).status_code == 401


async def test_the_nightly_summary_carries_the_queue(sessionmaker_for_test):
    await seed_week(sessionmaker_for_test)
    await week(sessionmaker_for_test, 2, 1)
    async with client_for(sessionmaker_for_test, answers()) as client:
        summary = (await client.post("/api/closet/jobs/plan")).json()
    assert summary["queue"] == {
        "ranked": 1,
        "struck": 0,
        "failed": 0,
        "waiting": 0,
        "skipped": None,
    }
    async with sessionmaker_for_test() as session:
        status = await session.get(ClosetSetting, "plan.last_run")
    assert status.value["queue"] == summary["queue"]


async def test_the_nightly_drain_is_skipped_after_a_chip_failed(sessionmaker_for_test):
    await seed_week(sessionmaker_for_test)
    await week(sessionmaker_for_test, 2, 2)
    provider = FakeProvider(*[daily_quota()] * 20)
    async with client_for(sessionmaker_for_test, provider) as client:
        summary = (await client.post("/api/closet/jobs/plan")).json()
    assert len(provider.calls) == 1  # the first chip only: no drain call
    assert summary["queue"]["struck"] == 0
    assert summary["queue"]["skipped"]
    assert summary["queue"]["waiting"] == 4
    queued = [
        r for r in await rows(sessionmaker_for_test) if r.day >= DAY + timedelta(days=2)
    ]
    assert [r.queue_attempts for r in queued] == [0, 0]


@pytest.mark.parametrize("answer", [pick_any, FAIL])
async def test_a_row_pinned_during_the_call_is_left_alone(
    sessionmaker_for_test, answer
):
    await seed_week(sessionmaker_for_test)
    await week(sessionmaker_for_test, 0, 1)
    before = (await rows(sessionmaker_for_test))[0].body

    class Pinning(FakeProvider):
        async def complete_json(self, *args, **kwargs):
            async with sessionmaker_for_test() as session:
                (row,) = (await session.scalars(select(OutfitPlan))).all()
                row.state = OutfitPlanState.PINNED
                await session.commit()
            return await super().complete_json(*args, **kwargs)

    result = await drain(sessionmaker_for_test, Pinning(answer))
    (row,) = await rows(sessionmaker_for_test)
    assert result.json() == {
        "ranked": 0,
        "struck": 0,
        "failed": 0,
        "waiting": 0,
        "moved": [],
    }
    assert row.state == OutfitPlanState.PINNED and row.body == before
    assert row.queue_state == OutfitPlanQueue.NONE and row.queue_attempts == 0


async def test_a_locked_waiting_row_drains_with_its_lock(sessionmaker_for_test):
    ids = await seed_week(sessionmaker_for_test)
    locked = "top 5"
    await week(sessionmaker_for_test, 0, 1)
    async with sessionmaker_for_test() as session:
        (row,) = (await session.scalars(select(OutfitPlan))).all()
        # GET /today stores a stale plan again under its kept Build-around lock.
        row.body = {**row.body, "lock": ids[locked]}
        await session.commit()

    def pick_locked(prompt):
        """The locked top is fixed: the model fills the other slots only."""
        index = numbers(prompt)
        lead = [index["wool coat"], index["grey sweater"], index["chinos"]]
        lead.append(index["brown boots"])
        return {"outfits": [{"indices": lead, "reason": "Built around it."}]}

    provider = answers(pick_locked)
    result = await drain(sessionmaker_for_test, provider)
    assert result.json()["ranked"] == 1
    (row,) = await rows(sessionmaker_for_test)
    assert row.body["ranked_by"] == "model"
    assert row.body["lock"] == ids[locked]
    assert tops_of(row.body) == {ids[locked]}
    assert "Already chosen for top (they chose it): top 5" in provider.calls[0][0]


async def test_the_drain_keeps_a_later_pinned_top_out_of_an_earlier_day(
    sessionmaker_for_test,
):
    ids = await seed_week(sessionmaker_for_test)
    names = {value: key for key, value in ids.items()}
    await week(sessionmaker_for_test, 0, 3)
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        assert (await pin(client, 2)).status_code == 200
    reserved = names[next(iter(tops_of((await rows(sessionmaker_for_test))[2].body)))]
    provider = answers()
    result = await drain(sessionmaker_for_test, provider)
    assert result.json()["ranked"] == 1  # Mon, the first waiting row
    assert reserved not in numbers(provider.calls[0][0])
    found = await rows(sessionmaker_for_test)
    assert found[0].body["ranked_by"] == "model"
    assert tops_of(found[0].body).isdisjoint(tops_of(found[2].body))


async def test_the_nightly_drain_starts_at_tomorrow(sessionmaker_for_test):
    await seed_week(sessionmaker_for_test)
    await week(sessionmaker_for_test, 0, 1)  # today's row waits
    await week(sessionmaker_for_test, 3, 1)
    async with client_for(sessionmaker_for_test, answers()) as client:
        summary = (await client.post("/api/closet/jobs/plan")).json()
    assert summary["queue"]["ranked"] == 1
    today_row, later = [
        r
        for r in await rows(sessionmaker_for_test)
        if r.day in (DAY, DAY + timedelta(days=3))
    ]
    assert today_row.queue_state == OutfitPlanQueue.WAITING
    assert today_row.body["ranked_by"] == "template"
    assert later.body["ranked_by"] == "model"
    # The count is the nightly's own: today's row is not promised.
    assert summary["queue"]["waiting"] == 0
    # The button keeps today (and counts it).
    result = await drain(sessionmaker_for_test, answers())
    assert result.json()["ranked"] == 1


async def test_the_button_drains_the_plan_in_view_first(sessionmaker_for_test):
    await seed_week(sessionmaker_for_test)
    await week(sessionmaker_for_test, 0, 3)
    middle = DAY + timedelta(days=1)
    _first, second, _third = await rows(sessionmaker_for_test)
    target = {
        "day": middle.isoformat(),
        "occasion": second.occasion,
        "bike": second.bike,
    }
    async with client_for(sessionmaker_for_test, answers()) as client:
        result = await client.post("/api/closet/plans/queue/run", json=target)
    assert result.json() == {
        "ranked": 1,
        "struck": 0,
        "failed": 0,
        "waiting": 2,
        "moved": [],
    }
    found = await rows(sessionmaker_for_test)
    assert [r.body["ranked_by"] for r in found] == ["template", "model", "template"]
    # A target that is not waiting leaves the order as it is.
    async with client_for(sessionmaker_for_test, answers()) as client:
        again = await client.post("/api/closet/plans/queue/run", json=target)
    assert again.json()["ranked"] == 1
    found = await rows(sessionmaker_for_test)
    assert [r.body["ranked_by"] for r in found] == ["model", "model", "template"]


@pytest.mark.parametrize(
    ("offset", "field"),
    [(2, "bike"), (2, "occasion")],
    ids=["bike past the chips", "occasion past the chips"],
)
async def test_an_override_orphans_a_waiting_row_the_drain_never_sends(
    sessionmaker_for_test, offset, field
):
    """#680: the plan under the old (occasion, bike) is nobody's day any more.
    (Any plan of today or tomorrow is somebody's: Today serves every occasion
    and bike, so only a row further out is orphaned.)"""
    await seed_week(sessionmaker_for_test)
    await week(sessionmaker_for_test, offset, 1)
    (old,) = await rows(sessionmaker_for_test)
    change = (
        {"bike": not old.bike}
        if field == "bike"
        else {"occasion": "weekend" if old.occasion != "weekend" else "office"}
    )
    async with sessionmaker_for_test() as session:
        session.add(ClosetDayOverride(day=old.day, **change))
        await session.commit()
    provider = answers()
    skipped = await drain(sessionmaker_for_test, provider)
    assert provider.calls == []
    assert skipped.json() == {
        "ranked": 0,
        "struck": 0,
        "failed": 0,
        "waiting": 0,  # an orphan is not counted as work to do
        "moved": [],
    }
    (old,) = await rows(sessionmaker_for_test)
    assert (old.queue_state, old.queue_attempts) == (OutfitPlanQueue.WAITING, 0)
    # The day's own row is planned under the override, and is the one sent.
    await week(sessionmaker_for_test, offset, 1)
    ranked = await drain(sessionmaker_for_test, provider)
    assert ranked.json()["ranked"] == 1 and len(provider.calls) == 1
    new = [
        r for r in await rows(sessionmaker_for_test) if r.body["ranked_by"] == "model"
    ]
    assert len(new) == 1 and (new[0].occasion, new[0].bike) != (old.occasion, old.bike)
    assert new[0].queue_state == OutfitPlanQueue.NONE
    (still,) = [
        r for r in await rows(sessionmaker_for_test) if r.body["ranked_by"] != "model"
    ]
    assert (still.occasion, still.bike) == (old.occasion, old.bike)
    assert still.queue_state == OutfitPlanQueue.WAITING


@pytest.mark.parametrize(
    ("occasion", "bike"), [("travel", False), ("office", True), ("office", False)]
)
async def test_try_now_ranks_the_chip_in_view(sessionmaker_for_test, occasion, bike):
    """A Today chip outside the weekly pattern, or a flipped bike toggle, is a
    waiting plan somebody is looking at: Try now takes it, not the day's row."""
    await seed_week(sessionmaker_for_test)
    await week(sessionmaker_for_test, 0, 1)
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        shown = await client.get(
            f"/api/closet/today?occasion={occasion}&bike={str(bike).lower()}"
        )
        assert shown.status_code == 200, shown.text
    target = {"day": DAY.isoformat(), "occasion": occasion, "bike": bike}
    async with client_for(sessionmaker_for_test, answers()) as client:
        await client.post("/api/closet/plans/queue/run", json=target)
    ranked = {(r.occasion, r.bike): r for r in await rows(sessionmaker_for_test)}
    assert ranked[(occasion, bike)].body["ranked_by"] == "model"
    assert ranked[(occasion, bike)].queue_state == OutfitPlanQueue.NONE
