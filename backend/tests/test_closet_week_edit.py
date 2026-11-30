"""The Week page's edits (#563): `POST /week/plan` modes (`fill`, `redo`), the
follow-on check, and every writer of `outfit_plans` against the two new row
states (a model plan waiting again; a failed row asked for again)."""

from __future__ import annotations

import copy
from contextlib import asynccontextmanager
from datetime import timedelta

import pytest
from fastapi import FastAPI
from httpx2 import ASGITransport, AsyncClient
from sqlalchemy import select
from starlette.middleware.sessions import SessionMiddleware

from closet_today_routes import UNPINNED_NOTE, create_closet_today_router
from llm import LLMError
from models import (
    Garment,
    GarmentCategory,
    GarmentStatus,
    OutfitPlan,
    OutfitPlanQueue,
    OutfitPlanState,
)
from tests.test_closet_plan_queue import FAIL, answers
from tests.test_closet_today import DAY, FakeProvider, client_for, daily_quota
from tests.test_closet_week import boom, iso, pin, seed_week, swap_top, tops_of

pytestmark = pytest.mark.asyncio


@asynccontextmanager
async def edit_client(factory, provider_factory=boom):
    """A signed-in client whose provider factory fails the test when it is
    called: a week call must never build a model."""
    app = FastAPI()
    app.include_router(
        create_closet_today_router(
            factory, provider_factory=provider_factory, today=lambda: DAY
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
        yield client


async def week(client, start, days, mode=None):
    body = {"start": iso(start), "days": days}
    if mode is not None:
        body["mode"] = mode
    return await client.post("/api/closet/week/plan", json=body)


async def row_on(factory, offset):
    async with factory() as session:
        return await session.scalar(
            select(OutfitPlan).where(OutfitPlan.day == DAY + timedelta(days=offset))
        )


async def edit_row(factory, offset, **fields):
    async with factory() as session:
        row = await session.scalar(
            select(OutfitPlan).where(OutfitPlan.day == DAY + timedelta(days=offset))
        )
        for name, value in fields.items():
            setattr(row, name, value)
        await session.commit()


async def packed_piece(factory) -> str:
    async with factory() as session:
        gone = Garment(
            name="old scarf",
            category=GarmentCategory.TOP,
            warmth=1,
            formality=3,
            seasons=[],
            status=GarmentStatus.PACKED,
            tag_attempts=0,
        )
        session.add(gone)
        await session.commit()
        return str(gone.id)


def with_top(body, top_id):
    """The body with its lead's top (and nothing else) replaced."""
    return {**copy.deepcopy(body), "lead": swap_top(body["lead"], top_id)}


async def rank_day_zero(factory):
    """Rank today's waiting row with a model answer: a model body, queue none."""
    async with client_for(factory, answers()) as client:
        ranked = await client.post("/api/closet/plans/queue/run")
    assert ranked.json()["ranked"] == 1
    row = await row_on(factory, 0)
    assert row.body["ranked_by"] == "model" and row.queue_state == OutfitPlanQueue.NONE


def queue_of(row):
    return (row.queue_state, row.queue_attempts, row.queue_note)


# --- the response and the modes ----------------------------------------------


async def test_a_default_call_answers_moved_and_queued(sessionmaker_for_test):
    await seed_week(sessionmaker_for_test)
    async with edit_client(sessionmaker_for_test) as client:
        response = await week(client, 0, 3)
    body = response.json()
    assert response.status_code == 200
    assert body["moved"] == []
    assert body["queued"] == [iso(0), iso(1), iso(2)]
    assert len(body["days"]) == 3


async def test_an_unknown_mode_is_422(sessionmaker_for_test):
    async with edit_client(sessionmaker_for_test) as client:
        assert (await week(client, 0, 1, "everything")).status_code == 422


async def test_fill_keeps_a_model_ranked_day_byte_for_byte(sessionmaker_for_test):
    await seed_week(sessionmaker_for_test)
    async with edit_client(sessionmaker_for_test) as client:
        await week(client, 0, 3)
    await rank_day_zero(sessionmaker_for_test)
    before = await row_on(sessionmaker_for_test, 0)
    async with edit_client(sessionmaker_for_test) as client:
        filled = (await week(client, 0, 4, "fill")).json()
    after = await row_on(sessionmaker_for_test, 0)
    assert after.body == before.body and after.body["ranked_by"] == "model"
    assert queue_of(after) == queue_of(before) == (OutfitPlanQueue.NONE, 0, None)
    assert after.planned_at == before.planned_at
    assert filled["days"][0]["plan"] == before.body
    assert filled["queued"] == [iso(3)]  # only the day with no row
    assert filled["moved"] == []


async def test_replace_still_plans_a_model_ranked_day_again(sessionmaker_for_test):
    await seed_week(sessionmaker_for_test)
    async with edit_client(sessionmaker_for_test) as client:
        await week(client, 0, 1)
    await rank_day_zero(sessionmaker_for_test)
    async with edit_client(sessionmaker_for_test) as client:
        await week(client, 0, 1)
    row = await row_on(sessionmaker_for_test, 0)
    assert row.body["ranked_by"] == "template"
    assert row.queue_state == OutfitPlanQueue.WAITING


async def test_fill_plans_a_turned_down_day_and_a_day_with_no_row(
    sessionmaker_for_test,
):
    await seed_week(sessionmaker_for_test)
    async with edit_client(sessionmaker_for_test) as client:
        base = (await week(client, 0, 3)).json()["days"]
        target = tops_of(base[1]["plan"]).pop()
        kept_top = tops_of(base[2]["plan"]).pop()
        await client.post(
            "/api/closet/feedback",
            json={"garment_id": target, "kind": "not_today", "day": iso(1)},
        )
        filled = (await week(client, 0, 4, "fill")).json()
    assert filled["queued"] == [iso(1), iso(3)]
    assert target not in tops_of(filled["days"][1]["plan"])
    assert tops_of(filled["days"][2]["plan"]) == {kept_top}  # a valid day stays
    row = await row_on(sessionmaker_for_test, 1)
    assert row.queue_state == OutfitPlanQueue.WAITING


async def test_redo_keeps_the_plan_and_queues_it_again(sessionmaker_for_test):
    await seed_week(sessionmaker_for_test)
    async with edit_client(sessionmaker_for_test) as client:
        await week(client, 0, 4)
    await rank_day_zero(sessionmaker_for_test)
    await edit_row(
        sessionmaker_for_test,
        2,
        queue_state=OutfitPlanQueue.FAILED,
        queue_attempts=3,
        queue_note="The model could not rank this",
    )
    async with edit_client(sessionmaker_for_test) as client:
        await pin(client, 1)
    # Day 3 is worn: a record, never touched.
    await edit_row(sessionmaker_for_test, 3, state=OutfitPlanState.WORN)
    before = [await row_on(sessionmaker_for_test, n) for n in range(4)]
    snapshot = [(r.body, r.state, queue_of(r), r.planned_at) for r in before]
    async with edit_client(sessionmaker_for_test) as client:
        redone = (await week(client, 0, 4, "redo")).json()
    after = [await row_on(sessionmaker_for_test, n) for n in range(4)]
    # Day 0: a model body kept as it is, now waiting with no strikes.
    assert after[0].body == snapshot[0][0] and after[0].body["ranked_by"] == "model"
    assert queue_of(after[0]) == (OutfitPlanQueue.WAITING, 0, None)
    assert after[0].planned_at == snapshot[0][3]
    # Day 1: pinned, kept (queue left alone, so unpinning puts it back).
    assert after[1].state == OutfitPlanState.PINNED
    assert after[1].body["lead"] == snapshot[1][0]["lead"]
    assert queue_of(after[1]) == snapshot[1][2]
    # Day 2: failed, now waiting with a fresh three strikes, body kept.
    assert after[2].body == snapshot[2][0]
    assert queue_of(after[2]) == (OutfitPlanQueue.WAITING, 0, None)
    # Day 3: worn, untouched.
    assert (after[3].body, after[3].state, queue_of(after[3])) == snapshot[3][:3]
    assert redone["queued"] == [iso(0), iso(2)]
    assert redone["moved"] == []
    assert [d["state"] for d in redone["days"]] == [
        "projected",
        "pinned",
        "projected",
        "worn",
    ]
    assert redone["days"][0]["plan"] == snapshot[0][0]


async def test_fill_and_redo_start_a_failed_stale_day_over(sessionmaker_for_test):
    """A failed row stays failed under `store()`, so a stale failed day that
    `fill` or `redo` plans again must be reset, or it would be reported
    queued and never drained. `replace` keeps its old behaviour."""
    await seed_week(sessionmaker_for_test)
    gone = await packed_piece(sessionmaker_for_test)
    for mode, expected in (
        ("replace", (OutfitPlanQueue.FAILED, 3)),
        ("fill", (OutfitPlanQueue.WAITING, 0)),
        ("redo", (OutfitPlanQueue.WAITING, 0)),
    ):
        async with edit_client(sessionmaker_for_test) as client:
            await week(client, 0, 1)
        row = await row_on(sessionmaker_for_test, 0)
        await edit_row(
            sessionmaker_for_test,
            0,
            body=with_top(row.body, gone),
            queue_state=OutfitPlanQueue.FAILED,
            queue_attempts=3,
        )
        async with edit_client(sessionmaker_for_test) as client:
            await week(client, 0, 1, mode)
        row = await row_on(sessionmaker_for_test, 0)
        assert gone not in tops_of(row.body)
        assert (row.queue_state, row.queue_attempts) == expected, mode


async def test_redo_never_builds_a_provider(sessionmaker_for_test):
    await seed_week(sessionmaker_for_test)
    async with edit_client(sessionmaker_for_test, boom) as client:
        await week(client, 0, 2)
        assert (await week(client, 0, 2, "redo")).status_code == 200
        assert (await week(client, 0, 2, "fill")).status_code == 200


# --- every state, every mode (the writer table) ------------------------------

STATES = ["worn", "pinned", "pinned_dead", "model", "failed", "stale", "waiting"]


async def build_states(factory):
    """Day n holds STATES[n]; the lead of each is recorded for comparison."""
    await seed_week(factory)
    gone = await packed_piece(factory)
    async with edit_client(factory) as client:
        await week(client, 0, 7)
    rows = {n: await row_on(factory, n) for n in range(7)}
    await edit_row(factory, 0, state=OutfitPlanState.WORN)
    await edit_row(factory, 1, state=OutfitPlanState.PINNED)
    await edit_row(
        factory,
        2,
        state=OutfitPlanState.PINNED,
        body=with_top(rows[2].body, gone),
    )
    await edit_row(
        factory,
        3,
        body={**rows[3].body, "ranked_by": "model"},
        queue_state=OutfitPlanQueue.NONE,
    )
    await edit_row(
        factory,
        4,
        queue_state=OutfitPlanQueue.FAILED,
        queue_attempts=3,
        queue_note="The model could not rank this",
    )
    await edit_row(factory, 5, body=with_top(rows[5].body, gone))
    await edit_row(factory, 6, queue_attempts=2, queue_note="Not usable")
    return gone, {n: await row_on(factory, n) for n in range(7)}


@pytest.mark.parametrize("mode", ["fill", "replace", "redo"])
async def test_every_row_state_in_every_mode(sessionmaker_for_test, mode):
    gone, before = await build_states(sessionmaker_for_test)
    async with edit_client(sessionmaker_for_test) as client:
        response = (await week(client, 0, 7, mode)).json()
    after = {n: await row_on(sessionmaker_for_test, n) for n in range(7)}
    # worn: the record, in every mode
    assert after[0].state == OutfitPlanState.WORN
    assert after[0].body == before[0].body
    # pinned and valid: kept, queue untouched
    assert after[1].state == OutfitPlanState.PINNED
    assert after[1].body["lead"] == before[1].body["lead"]
    assert queue_of(after[1]) == queue_of(before[1])
    # pinned naming a piece no longer in the closet: unpinned and planned again
    assert after[2].state == OutfitPlanState.PROJECTED
    assert gone not in tops_of(after[2].body)
    assert after[2].body["notes"] == [UNPINNED_NOTE]
    assert after[2].queue_state == OutfitPlanQueue.WAITING
    # a stale projected day: planned again by rules
    assert gone not in tops_of(after[5].body)
    assert after[5].body["ranked_by"] == "template"
    assert after[5].queue_state == OutfitPlanQueue.WAITING
    queued = {d for d in response["queued"]}
    assert {iso(2), iso(5)} <= queued
    assert iso(0) not in queued and iso(1) not in queued

    if mode == "fill":
        for n in (3, 4, 6):
            assert after[n].body == before[n].body
            assert queue_of(after[n]) == queue_of(before[n])
        assert queued == {iso(2), iso(5)}
    elif mode == "replace":
        assert after[3].body["ranked_by"] == "template"
        assert after[3].queue_state == OutfitPlanQueue.WAITING
        # unchanged behaviour: a failed row stays failed under store()
        assert queue_of(after[4])[:2] == (OutfitPlanQueue.FAILED, 3)
        assert after[6].queue_attempts == 2
        assert queued == {iso(n) for n in (2, 3, 4, 5, 6)}
    else:
        for n in (3, 4, 6):
            assert after[n].body == before[n].body
            assert after[n].planned_at == before[n].planned_at
            assert queue_of(after[n]) == (OutfitPlanQueue.WAITING, 0, None)
        assert queued == {iso(n) for n in (2, 3, 4, 5, 6)}


# --- the follow-on check -------------------------------------------------------


async def follow_setup(factory, *, through=5):
    """Tue..(Tue+through) planned (Sat is +4, next Sunday +5). Returns the
    wednesday top `wed` and the stored lead tops by offset."""
    ids = await seed_week(factory)
    async with edit_client(factory) as client:
        await week(client, 0, through + 1)
    tops = {}
    for n in range(through + 1):
        tops[n] = next(iter(tops_of((await row_on(factory, n)).body)))
    return ids, tops


async def make_wednesday_change(factory, tops):
    """Wednesday's stored lead is another day's, so re-planning it changes the
    lead back to its own top (`tops[1]`)."""
    sat = await row_on(factory, 4)
    wed = await row_on(factory, 1)
    await edit_row(factory, 1, body={**wed.body, "lead": sat.body["lead"]})


async def put_top(factory, offset, top):
    row = await row_on(factory, offset)
    await edit_row(factory, offset, body=with_top(row.body, top))


async def test_a_changed_day_moves_only_the_later_day_that_repeats_it(
    sessionmaker_for_test,
):
    _, tops = await follow_setup(sessionmaker_for_test)
    await make_wednesday_change(sessionmaker_for_test, tops)
    await put_top(sessionmaker_for_test, 3, tops[1])  # Friday takes Wednesday's top
    thursday = (await row_on(sessionmaker_for_test, 2)).body
    saturday = (await row_on(sessionmaker_for_test, 4)).body
    async with edit_client(sessionmaker_for_test) as client:
        response = (await week(client, 1, 1)).json()
    assert tops_of(response["days"][0]["plan"]) == {tops[1]}
    assert response["moved"] == [iso(3)]
    friday = await row_on(sessionmaker_for_test, 3)
    assert tops[1] not in tops_of(friday.body)
    assert friday.queue_state == OutfitPlanQueue.WAITING
    assert (await row_on(sessionmaker_for_test, 2)).body == thursday
    assert (await row_on(sessionmaker_for_test, 4)).body == saturday


async def test_a_pinned_later_day_is_not_moved_but_says_it_repeats(
    sessionmaker_for_test,
):
    _, tops = await follow_setup(sessionmaker_for_test)
    await make_wednesday_change(sessionmaker_for_test, tops)
    await put_top(sessionmaker_for_test, 3, tops[1])
    await edit_row(sessionmaker_for_test, 3, state=OutfitPlanState.PINNED)
    async with edit_client(sessionmaker_for_test) as client:
        response = (await week(client, 1, 1)).json()
    assert response["moved"] == []
    friday = await row_on(sessionmaker_for_test, 3)
    assert friday.state == OutfitPlanState.PINNED
    assert tops_of(friday.body) == {tops[1]}
    wednesday = (DAY + timedelta(days=1)).strftime("%A")
    assert friday.body["notes"] == [f"Repeats the top from {wednesday}"]


async def test_a_conflict_with_an_unchanged_day_is_left_alone(sessionmaker_for_test):
    _, tops = await follow_setup(sessionmaker_for_test)
    await make_wednesday_change(sessionmaker_for_test, tops)
    await put_top(sessionmaker_for_test, 4, tops[2])  # Saturday repeats Thursday
    saturday = (await row_on(sessionmaker_for_test, 4)).body
    async with edit_client(sessionmaker_for_test) as client:
        response = (await week(client, 1, 1)).json()
    assert response["moved"] == []
    assert (await row_on(sessionmaker_for_test, 4)).body == saturday


async def test_a_stale_later_day_is_not_moved(sessionmaker_for_test):
    _, tops = await follow_setup(sessionmaker_for_test)
    await make_wednesday_change(sessionmaker_for_test, tops)
    await put_top(sessionmaker_for_test, 4, tops[1])  # Saturday repeats Wednesday
    saturday = (await row_on(sessionmaker_for_test, 4)).body
    async with edit_client(sessionmaker_for_test) as client:
        await client.post(
            "/api/closet/feedback",
            json={"garment_id": tops[1], "kind": "not_today", "day": iso(4)},
        )
        response = (await week(client, 1, 1)).json()
    assert response["moved"] == []
    assert (await row_on(sessionmaker_for_test, 4)).body == saturday


async def test_the_walk_stops_at_the_end_of_the_week(sessionmaker_for_test):
    _, tops = await follow_setup(sessionmaker_for_test)
    await make_wednesday_change(sessionmaker_for_test, tops)
    await put_top(sessionmaker_for_test, 5, tops[1])  # next Sunday
    sunday = (await row_on(sessionmaker_for_test, 5)).body
    async with edit_client(sessionmaker_for_test) as client:
        response = (await week(client, 1, 1)).json()
    assert response["moved"] == []
    assert (await row_on(sessionmaker_for_test, 5)).body == sunday


async def test_a_moved_day_carries_the_change_on(sessionmaker_for_test):
    """A day the check moved joins the changed days, so a later day repeating
    its new top moves too."""
    _, tops = await follow_setup(sessionmaker_for_test)
    await make_wednesday_change(sessionmaker_for_test, tops)
    await put_top(sessionmaker_for_test, 2, tops[1])  # Thursday repeats Wednesday
    thursday_new = None
    async with edit_client(sessionmaker_for_test) as client:
        first = (await week(client, 1, 1)).json()
    assert first["moved"] == [iso(2)]
    thursday_new = next(iter(tops_of((await row_on(sessionmaker_for_test, 2)).body)))
    assert thursday_new != tops[1]


# --- the new row states against every other writer ---------------------------


async def test_the_nightly_step_leaves_a_waiting_model_plan_for_the_drain(
    sessionmaker_for_test,
):
    """Tomorrow's model plan, asked for again, must survive a nightly run in
    which the model fails: a chip plan stored over it would lose it."""
    await seed_week(sessionmaker_for_test)
    async with edit_client(sessionmaker_for_test) as client:
        await week(client, 1, 1)
    await edit_row(
        sessionmaker_for_test,
        1,
        body={**(await row_on(sessionmaker_for_test, 1)).body, "ranked_by": "model"},
        queue_state=OutfitPlanQueue.WAITING,
    )
    before = await row_on(sessionmaker_for_test, 1)
    provider = FakeProvider(FAIL, FAIL, FAIL, FAIL)
    async with client_for(sessionmaker_for_test, provider) as client:
        assert (await client.post("/api/closet/jobs/plan")).status_code == 200
    after = await row_on(sessionmaker_for_test, 1)
    assert after.body == before.body  # the plan on screen is still the model's
    # The other chips' calls failed, so the night skipped its drain: the
    # redo waits for the next run, still marked, with no strike.
    assert queue_of(after) == (OutfitPlanQueue.WAITING, 0, None)


async def test_today_serves_a_waiting_model_plan_as_it_is(sessionmaker_for_test):
    await seed_week(sessionmaker_for_test)
    async with edit_client(sessionmaker_for_test) as client:
        await week(client, 0, 1)
    await rank_day_zero(sessionmaker_for_test)
    async with edit_client(sessionmaker_for_test) as client:
        await week(client, 0, 1, "redo")
        today = (await client.get("/api/closet/today")).json()
    row = await row_on(sessionmaker_for_test, 0)
    assert today["plan"] == row.body and today["planned_just_now"] is False
    assert today["queue_state"] == "waiting"


async def test_wore_makes_a_waiting_model_plan_worn_and_never_drained(
    sessionmaker_for_test,
):
    ids = await seed_week(sessionmaker_for_test)
    async with edit_client(sessionmaker_for_test) as client:
        await week(client, 0, 1)
    await rank_day_zero(sessionmaker_for_test)
    async with edit_client(sessionmaker_for_test) as client:
        await week(client, 0, 1, "redo")
        wore = await client.post(
            "/api/closet/wore",
            json={
                "occasion": "office",
                "bike": False,
                "garments": [
                    {"slot": "top", "id": ids["top 0"]},
                    {"slot": "bottom", "id": ids["chinos"]},
                ],
            },
        )
    assert wore.status_code == 201
    provider = answers()
    async with client_for(sessionmaker_for_test, provider) as client:
        run = (await client.post("/api/closet/plans/queue/run")).json()
        today = (await client.get("/api/closet/today")).json()
    assert run["ranked"] == 0 and provider.calls == []
    row = await row_on(sessionmaker_for_test, 0)
    assert row.state == OutfitPlanState.WORN
    assert today["queue_state"] == "none"


async def test_pin_and_unpin_give_a_waiting_model_plan_back_as_it_was(
    sessionmaker_for_test,
):
    await seed_week(sessionmaker_for_test)
    async with edit_client(sessionmaker_for_test) as client:
        await week(client, 0, 1)
    await rank_day_zero(sessionmaker_for_test)
    async with edit_client(sessionmaker_for_test) as client:
        await week(client, 0, 1, "redo")
        before = await row_on(sessionmaker_for_test, 0)
        await pin(client, 0)
        read = (await client.get(f"/api/closet/week?day={iso(0)}")).json()
        pinned = next(d for d in read["days"] if d["day"] == iso(0))
        assert pinned["state"] == "pinned" and pinned["queue_state"] == "none"
        await pin(client, 0, False)
    after = await row_on(sessionmaker_for_test, 0)
    assert (after.body, queue_of(after), after.state) == (
        before.body,
        queue_of(before),
        OutfitPlanState.PROJECTED,
    )
    assert queue_of(after) == (OutfitPlanQueue.WAITING, 0, None)


async def test_the_drain_answers_a_redo_and_a_failed_call_keeps_the_plan(
    sessionmaker_for_test,
):
    await seed_week(sessionmaker_for_test)
    async with edit_client(sessionmaker_for_test) as client:
        await week(client, 0, 1)
    await rank_day_zero(sessionmaker_for_test)
    kept = (await row_on(sessionmaker_for_test, 0)).body
    async with edit_client(sessionmaker_for_test) as client:
        await week(client, 0, 1, "redo")
    # An outage: the plan stays, no strike, still waiting (with the reason).
    async with client_for(sessionmaker_for_test, FakeProvider(daily_quota())) as client:
        out = (await client.post("/api/closet/plans/queue/run")).json()
    row = await row_on(sessionmaker_for_test, 0)
    assert out["ranked"] == 0 and out["struck"] == 0
    assert row.body == kept and queue_of(row)[:2] == (OutfitPlanQueue.WAITING, 0)
    # A bad answer: one strike, the plan still stays.
    async with client_for(sessionmaker_for_test, FakeProvider(FAIL)) as client:
        struck = (await client.post("/api/closet/plans/queue/run")).json()
    row = await row_on(sessionmaker_for_test, 0)
    assert struck["struck"] == 1 and row.body == kept
    assert queue_of(row)[:2] == (OutfitPlanQueue.WAITING, 1)
    # A good answer replaces it and clears the queue.
    async with client_for(sessionmaker_for_test, answers()) as client:
        done = (await client.post("/api/closet/plans/queue/run")).json()
    row = await row_on(sessionmaker_for_test, 0)
    assert done["ranked"] == 1
    assert row.queue_state == OutfitPlanQueue.NONE and row.queue_attempts == 0


async def test_a_failed_day_asked_for_again_can_be_drained(sessionmaker_for_test):
    await seed_week(sessionmaker_for_test)
    async with edit_client(sessionmaker_for_test) as client:
        await week(client, 0, 1)
    await edit_row(
        sessionmaker_for_test,
        0,
        queue_state=OutfitPlanQueue.FAILED,
        queue_attempts=3,
        queue_note="The model could not rank this",
    )
    provider = answers()
    async with client_for(sessionmaker_for_test, provider) as client:
        before = (await client.post("/api/closet/plans/queue/run")).json()
    assert before["ranked"] == 0 and provider.calls == []  # failed is not drained
    async with edit_client(sessionmaker_for_test) as client:
        await week(client, 0, 1, "redo")
    async with client_for(sessionmaker_for_test, provider) as client:
        after = (await client.post("/api/closet/plans/queue/run")).json()
    assert after["ranked"] == 1
    assert (await row_on(sessionmaker_for_test, 0)).body["ranked_by"] == "model"


async def test_an_explicit_replan_over_a_waiting_model_plan_queues_it_again(
    sessionmaker_for_test,
):
    await seed_week(sessionmaker_for_test)
    async with edit_client(sessionmaker_for_test) as client:
        await week(client, 0, 1)
    await rank_day_zero(sessionmaker_for_test)
    async with edit_client(sessionmaker_for_test) as client:
        await week(client, 0, 1, "redo")
    async with client_for(sessionmaker_for_test, FakeProvider(FAIL)) as client:
        replanned = await client.post("/api/closet/plan", json={})
    row = await row_on(sessionmaker_for_test, 0)
    assert replanned.status_code == 200
    assert row.body["ranked_by"] == "template"
    assert queue_of(row)[:2] == (OutfitPlanQueue.WAITING, 0)


async def test_an_override_leaves_a_waiting_model_plan_under_the_old_key(
    sessionmaker_for_test,
):
    await seed_week(sessionmaker_for_test)
    async with edit_client(sessionmaker_for_test) as client:
        await week(client, 0, 1)
    await rank_day_zero(sessionmaker_for_test)
    async with edit_client(sessionmaker_for_test) as client:
        await week(client, 0, 1, "redo")
        put = await client.put(
            f"/api/closet/days/{iso(0)}", json={"occasion": "weekend"}
        )
    assert put.json()["unpinned"] is False
    old = await row_on(sessionmaker_for_test, 0)
    assert old.occasion == "office" and old.body["ranked_by"] == "model"
    assert queue_of(old) == (OutfitPlanQueue.WAITING, 0, None)


async def test_an_error_type_is_what_the_drain_sees():
    """`FAIL` and `daily_quota` are the two failures these tests lean on."""
    assert isinstance(FAIL, LLMError) and isinstance(daily_quota(), LLMError)
