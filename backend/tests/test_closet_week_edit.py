"""The Week page's edits (#563): `POST /week/plan` modes (`fill`, `redo`), the
follow-on check, and every writer of `outfit_plans` against the two new row
states (a model plan waiting again; a failed row asked for again)."""

from __future__ import annotations

import asyncio
import copy
import os
import uuid
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from fastapi import FastAPI
from httpx2 import ASGITransport, AsyncClient
from sqlalchemy import select
from starlette.middleware.sessions import SessionMiddleware

import weather
from closet import domain as closet
from closet.today import week as today_week
from closet.today.base import UNPINNED_NOTE
from closet.wardrobe.profile_rules import load_profile, profile_out
from llm import LLMError
from models import (
    Garment,
    GarmentCategory,
    GarmentImage,
    GarmentStatus,
    OutfitPlan,
    OutfitPlanQueue,
    OutfitPlanState,
)
from tests.closet_today_support import install_today, today_deps
from tests.test_closet_plan_queue import FAIL, answers
from tests.test_closet_today import (
    DAY,
    FakeProvider,
    client_for,
    daily_quota,
    numbers,
)
from tests.test_closet_week import boom, iso, pin, seed_week, swap_top, tops_of

pytestmark = pytest.mark.asyncio


@asynccontextmanager
async def edit_client(factory, provider_factory=boom):
    """A signed-in client whose provider factory fails the test when it is
    called: a week call must never build a model."""
    app = FastAPI()
    install_today(app, factory, provider_factory=provider_factory, today=lambda: DAY)

    @app.middleware("http")
    async def _sign_in(request, call_next):
        request.session["user"] = {"sub": "1", "email": "admin@example.com"}
        return await call_next(request)

    app.add_middleware(SessionMiddleware, secret_key="test-secret", https_only=False)
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://testserver"
    ) as client:
        yield client


async def week(client, start, days, mode=None, rekeyed=None):
    body = {"start": iso(start), "days": days}
    if mode is not None:
        body["mode"] = mode
    if rekeyed is not None:
        body["rekeyed"] = rekeyed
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
    queued = set(response["queued"])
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
        assert queued == {iso(n) for n in (2, 3, 5, 6)}  # day 4 stays failed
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


async def test_a_replan_that_picks_the_same_outfit_is_not_moved(
    sessionmaker_for_test,
):
    """A later day the walk plans again that comes out as it was is neither
    stored again nor reported moved."""
    await follow_setup(sessionmaker_for_test)
    friday = await row_on(sessionmaker_for_test, 3)
    deps = today_deps(provider_factory=boom, today=lambda: DAY)
    async with sessionmaker_for_test() as session:
        profile = profile_out(await load_profile(session))
        # A "changed" Wednesday whose lead is Friday's own: what the replan
        # avoids is not in the projection, so it picks Friday's outfit again.
        garments = friday.body["lead"]["garments"]
        fake = closet.ProjectedDay(
            friday.day - timedelta(days=2),
            frozenset(g["id"] for g in garments),
            closet.outfit_key([(g["slot"], g["id"]) for g in garments]),
        )
        moved = await today_week.follow_on(
            deps,
            session,
            profile,
            [fake],
            friday.day + timedelta(days=1),
            after=fake.day,
        )
    again = await row_on(sessionmaker_for_test, 3)
    assert moved == []
    assert again.planned_at == friday.planned_at


@pytest.mark.parametrize("rekeyed", [True, False])
async def test_an_override_onto_an_existing_row_moves_the_day_that_repeats_it(
    sessionmaker_for_test, rekeyed
):
    """The day's chip changes to one that already has a plan: the kept plan is
    new to the days after it, so a later day repeating its top moves (only
    when the page says the key changed)."""
    _, tops = await follow_setup(sessionmaker_for_test)
    wed = await row_on(sessionmaker_for_test, 1)
    async with sessionmaker_for_test() as session:
        session.add(
            OutfitPlan(
                day=wed.day,
                occasion="weekend",
                bike=wed.bike,
                state=OutfitPlanState.PROJECTED,
                body={**wed.body, "occasion": "weekend"},
            )
        )
        await session.commit()
    await put_top(sessionmaker_for_test, 3, tops[1])  # Friday repeats Wednesday
    async with edit_client(sessionmaker_for_test) as client:
        put = await client.put(
            f"/api/closet/days/{iso(1)}", json={"occasion": "weekend"}
        )
        assert put.status_code == 200
        response = (await week(client, 1, 1, "fill", rekeyed)).json()
    assert response["moved"] == ([iso(3)] if rekeyed else [])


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


# --- GET /candidates?day= ----------------------------------------------------


async def candidate_ids(client, offset, slot="top", extra=""):
    path = f"/api/closet/candidates?slot={slot}&day={iso(offset)}{extra}"
    response = await client.get(path)
    assert response.status_code == 200, response.text
    return [t["id"] for t in response.json()["candidates"]]


async def test_candidates_read_the_asked_days_forecast(
    sessionmaker_for_test, monkeypatch
):
    seen = []

    async def spy(session, day, last=None):
        seen.append(day)
        return []

    monkeypatch.setattr(weather, "hours_for_day", spy)
    await seed_week(sessionmaker_for_test)
    async with edit_client(sessionmaker_for_test) as client:
        await candidate_ids(client, 3)
        await client.get("/api/closet/candidates?slot=top")
    assert seen == [DAY + timedelta(days=3), DAY]


async def test_candidates_use_that_days_turned_down_rows(sessionmaker_for_test):
    await seed_week(sessionmaker_for_test)
    async with edit_client(sessionmaker_for_test) as client:
        everything = await candidate_ids(client, 3)
        victim = everything[0]
        await client.post(
            "/api/closet/feedback",
            json={"garment_id": victim, "kind": "not_today", "day": iso(3)},
        )
        that_day = await candidate_ids(client, 3)
        another = await candidate_ids(client, 2)
        today_list = (await client.get("/api/closet/candidates?slot=top")).json()
    assert victim not in that_day
    assert victim in another
    assert victim in {t["id"] for t in today_list["candidates"]}


async def test_candidates_count_the_plans_before_the_day_as_worn(
    sessionmaker_for_test,
):
    await seed_week(sessionmaker_for_test)
    async with edit_client(sessionmaker_for_test) as client:
        await week(client, 0, 3)
        tuesday_top = next(iter(tops_of((await row_on(sessionmaker_for_test, 0)).body)))
        for_wednesday = await candidate_ids(client, 1)
        for_tuesday = await candidate_ids(client, 0)
        default = [
            t["id"]
            for t in (await client.get("/api/closet/candidates?slot=top")).json()[
                "candidates"
            ]
        ]
    assert tuesday_top in for_tuesday and tuesday_top in default
    assert tuesday_top not in for_wednesday or for_wednesday[-1] == tuesday_top
    assert len(for_wednesday) > 1


@pytest.mark.parametrize("offset", [-1, 15])
async def test_candidates_day_outside_the_window_is_422(sessionmaker_for_test, offset):
    async with edit_client(sessionmaker_for_test) as client:
        response = await client.get(
            f"/api/closet/candidates?slot=top&day={iso(offset)}"
        )
    assert response.status_code == 422


# --- POST /plans/{day}/swap --------------------------------------------------


async def swap(client, offset, slot, garment_id):
    return await client.post(
        f"/api/closet/plans/{iso(offset)}/swap",
        json={"slot": slot, "garment_id": garment_id},
    )


def lead_top(plan):
    return next(g for g in plan["lead"]["garments"] if g["slot"] == "top")


async def planned_week(factory, days=5):
    ids = await seed_week(factory)
    async with edit_client(factory) as client:
        await week(client, 0, days)
    return ids


async def test_a_swap_builds_the_tile_pins_and_records_the_original(
    sessionmaker_for_test,
):
    await planned_week(sessionmaker_for_test)
    before = await row_on(sessionmaker_for_test, 1)
    original = lead_top(before.body)
    async with edit_client(sessionmaker_for_test) as client:
        offered = (
            await client.get(f"/api/closet/candidates?slot=top&day={iso(1)}")
        ).json()["candidates"]
        later = {
            lead_top((await row_on(sessionmaker_for_test, n)).body)["id"]
            for n in (2, 3, 4)
        }
        pick = next(t for t in offered if t["id"] not in later | {original["id"]})
        response = await swap(client, 1, "top", pick["id"])
    body = response.json()
    assert response.status_code == 200
    assert body["state"] == "pinned" and body["moved"] == []
    assert (body["day"], body["occasion"], body["bike"]) == (iso(1), "office", False)
    lead = body["plan"]["lead"]
    assert lead_top(body["plan"]) == pick  # the server's own tile
    assert lead["swaps"] == {"top": original["id"]} and lead["swapped"] is True
    assert lead["reason"].endswith("(you swapped the top)")
    row = await row_on(sessionmaker_for_test, 1)
    assert row.state == OutfitPlanState.PINNED and row.body == body["plan"]
    assert queue_of(row) == queue_of(before) == (OutfitPlanQueue.WAITING, 0, None)


async def test_a_swapped_tile_counts_the_projected_days_like_candidates(
    sessionmaker_for_test,
):
    """A bottom planned on an earlier day is "worn" for the swapped tile too."""
    await planned_week(sessionmaker_for_test)

    def bottom(plan):
        return next(g for g in plan["lead"]["garments"] if g["slot"] == "bottom")

    early = bottom((await row_on(sessionmaker_for_test, 0)).body)
    async with edit_client(sessionmaker_for_test) as client:
        offered = (
            await client.get(f"/api/closet/candidates?slot=bottom&day={iso(2)}")
        ).json()["candidates"]
        tile = next(t for t in offered if t["id"] == early["id"])
        body = (await swap(client, 2, "bottom", early["id"])).json()
    assert tile["qualifier"].startswith("worn ")
    assert bottom(body["plan"]) == tile


async def test_swapping_back_clears_the_record(sessionmaker_for_test):
    await planned_week(sessionmaker_for_test)
    before = await row_on(sessionmaker_for_test, 1)
    original = lead_top(before.body)
    async with edit_client(sessionmaker_for_test) as client:
        offered = (
            await client.get(f"/api/closet/candidates?slot=top&day={iso(1)}")
        ).json()["candidates"]
        pick = next(t for t in offered if t["id"] != original["id"])
        await swap(client, 1, "top", pick["id"])
        other = next(t for t in offered if t["id"] not in (original["id"], pick["id"]))
        twice = (await swap(client, 1, "top", other["id"])).json()["plan"]["lead"]
        back = (await swap(client, 1, "top", original["id"])).json()
    # a second swap keeps the first pick as the original, and says so once
    assert twice["swaps"] == {"top": original["id"]}
    assert twice["reason"].count("(you swapped the top)") == 1
    lead = back["plan"]["lead"]
    assert "swaps" not in lead and "swapped" not in lead
    assert lead == before.body["lead"]
    assert back["state"] == "pinned"  # a swap keeps the pin; Undo unpins it


@pytest.mark.parametrize(
    "setup, slot, status",
    [
        ("none", "top", 404),
        ("worn", "top", 409),
        ("inactive", "top", 422),
        ("category", "top", 422),
        ("noslot", "mid", 422),
        ("turned_down", "top", 422),
        ("hamper", "top", 422),
    ],
)
async def test_swap_refusals(sessionmaker_for_test, setup, slot, status):
    ids = await planned_week(sessionmaker_for_test)
    original = lead_top((await row_on(sessionmaker_for_test, 1)).body)["id"]
    unused = next(i for n, i in ids.items() if n.startswith("top") and i != original)
    offset, garment = 1, unused
    if setup == "none":
        offset = 9  # nothing planned that far
    elif setup == "worn":
        await edit_row(sessionmaker_for_test, 1, state=OutfitPlanState.WORN)
    elif setup == "inactive":
        garment = await packed_piece(sessionmaker_for_test)
    elif setup == "category":
        garment = ids["chinos"]
    elif setup == "noslot":
        row = await row_on(sessionmaker_for_test, 1)
        lead = copy.deepcopy(row.body["lead"])
        lead["garments"] = [g for g in lead["garments"] if g["slot"] != "mid"]
        await edit_row(sessionmaker_for_test, 1, body={**row.body, "lead": lead})
        garment = ids["grey sweater"]
    if setup == "hamper":
        async with sessionmaker_for_test() as session:
            piece = await session.get(Garment, uuid.UUID(unused))
            piece.in_hamper_since = datetime(2026, 11, 9, 20, tzinfo=UTC)
            await session.commit()
    async with edit_client(sessionmaker_for_test) as client:
        if setup == "turned_down":
            await client.post(
                "/api/closet/feedback",
                json={"garment_id": unused, "kind": "not_today", "day": iso(1)},
            )
        response = await swap(client, offset, slot, garment)
    assert response.status_code == status, response.text
    if setup == "hamper":
        assert response.json()["detail"] == "That piece is in the wash"
    if status != 404:
        row = await row_on(sessionmaker_for_test, 1)
        assert "swaps" not in row.body["lead"]  # nothing was written
        assert row.state != OutfitPlanState.PINNED


async def test_swap_outside_the_window_is_422(sessionmaker_for_test):
    ids = await seed_week(sessionmaker_for_test)
    async with edit_client(sessionmaker_for_test) as client:
        late = await swap(client, 15, "top", ids["top 0"])
        past = await swap(client, -1, "top", ids["top 0"])
    assert late.status_code == past.status_code == 422


async def test_a_swap_that_repeats_a_later_top_moves_that_day(sessionmaker_for_test):
    await planned_week(sessionmaker_for_test)
    friday = await row_on(sessionmaker_for_test, 3)
    friday_top = lead_top(friday.body)["id"]
    async with edit_client(sessionmaker_for_test) as client:
        response = await swap(client, 1, "top", friday_top)
    assert response.status_code == 200
    # Friday first; a Saturday that then repeats Friday's new top moves too.
    assert response.json()["moved"][0] == iso(3)
    moved = await row_on(sessionmaker_for_test, 3)
    assert lead_top(moved.body)["id"] != friday_top
    assert moved.state == OutfitPlanState.PROJECTED
    assert queue_of(moved)[0] == OutfitPlanQueue.WAITING


async def test_a_swap_leaves_a_pinned_later_day_with_a_note(sessionmaker_for_test):
    await planned_week(sessionmaker_for_test)
    await edit_row(sessionmaker_for_test, 3, state=OutfitPlanState.PINNED)
    friday_top = lead_top((await row_on(sessionmaker_for_test, 3)).body)["id"]
    async with edit_client(sessionmaker_for_test) as client:
        response = await swap(client, 1, "top", friday_top)
    assert response.json()["moved"] == []
    friday = await row_on(sessionmaker_for_test, 3)
    assert friday.state == OutfitPlanState.PINNED
    assert friday.body["notes"] == [
        f"Repeats the top from {(DAY + timedelta(days=1)):%A}"
    ]


async def test_a_swap_that_repeats_an_earlier_day_says_so(sessionmaker_for_test):
    await planned_week(sessionmaker_for_test)
    tuesday_top = lead_top((await row_on(sessionmaker_for_test, 0)).body)["id"]
    async with edit_client(sessionmaker_for_test) as client:
        response = await swap(client, 2, "top", tuesday_top)
    assert response.json()["plan"]["notes"] == [f"Repeats the top from {DAY:%A}"]


async def test_the_swap_answers_409_while_the_drain_holds_the_lock(
    sessionmaker_for_test,
):
    """The model call can take a while; a swap that came in meanwhile must not
    write under it, and the drain's answer must still land."""
    ids = await planned_week(sessionmaker_for_test)
    gate = asyncio.Event()
    started = asyncio.Event()

    class Slow(FakeProvider):
        async def complete_json(
            self, prompt, schema, images=None, budget_seconds=None, trace=None
        ):
            started.set()
            await gate.wait()
            return await super().complete_json(prompt, schema, images, budget_seconds)

    provider = Slow(*answers().answers)
    async with client_for(sessionmaker_for_test, provider) as client:
        drain = asyncio.create_task(client.post("/api/closet/plans/queue/run"))
        await asyncio.wait_for(started.wait(), 10)
        busy = await swap(client, 1, "top", ids["top 7"])
        gate.set()
        done = await drain
    assert busy.status_code == 409
    assert done.json()["ranked"] == 1
    assert (await row_on(sessionmaker_for_test, 0)).body["ranked_by"] == "model"
    assert (await row_on(sessionmaker_for_test, 1)).state == OutfitPlanState.PROJECTED


async def test_the_nightly_step_and_make_week_keep_a_swapped_row(
    sessionmaker_for_test,
):
    ids = await planned_week(sessionmaker_for_test, 2)
    original = lead_top((await row_on(sessionmaker_for_test, 1)).body)["id"]
    pick = next(i for n, i in ids.items() if n.startswith("top") and i != original)
    async with edit_client(sessionmaker_for_test) as client:
        swapped = (await swap(client, 1, "top", pick)).json()["plan"]
        for mode in ("replace", "fill", "redo"):
            await week(client, 0, 2, mode)
        job = await client.post("/api/closet/jobs/plan")
    assert job.status_code == 200
    row = await row_on(sessionmaker_for_test, 1)
    assert row.state == OutfitPlanState.PINNED
    assert row.body["lead"] == swapped["lead"]


async def test_wore_makes_a_swapped_day_worn_with_what_was_worn(
    sessionmaker_for_test,
):
    ids = await planned_week(sessionmaker_for_test, 1)
    original = lead_top((await row_on(sessionmaker_for_test, 0)).body)["id"]
    pick = next(i for n, i in ids.items() if n.startswith("top") and i != original)
    async with edit_client(sessionmaker_for_test) as client:
        await swap(client, 0, "top", pick)
        wore = await client.post(
            "/api/closet/wore",
            json={
                "occasion": "office",
                "bike": False,
                "garments": [
                    {"slot": "top", "id": pick},
                    {"slot": "bottom", "id": ids["chinos"]},
                ],
            },
        )
        after = await swap(client, 0, "top", original)
    assert wore.status_code == 201
    assert (await row_on(sessionmaker_for_test, 0)).state == OutfitPlanState.WORN
    assert after.status_code == 409


async def test_unpinning_a_swapped_row_makes_it_replaceable_again(
    sessionmaker_for_test,
):
    ids = await planned_week(sessionmaker_for_test, 2)
    original = lead_top((await row_on(sessionmaker_for_test, 1)).body)["id"]
    pick = next(i for n, i in ids.items() if n.startswith("top") and i != original)
    async with edit_client(sessionmaker_for_test) as client:
        await swap(client, 1, "top", pick)
        await pin(client, 1, False)
        before = await row_on(sessionmaker_for_test, 1)
        await week(client, 1, 1)
    after = await row_on(sessionmaker_for_test, 1)
    assert before.body["lead"]["swapped"] is True
    assert "swapped" not in after.body["lead"]
    assert queue_of(before) == (OutfitPlanQueue.WAITING, 0, None)


async def _ready_cutouts(factory):
    """Every garment gets a ready cutout and a luma after the plans exist, so
    each stored tile still carries its plain URL."""
    from tests.test_closet_cutout import cutout_webp

    async with factory() as session:
        for image in (await session.scalars(select(GarmentImage))).all():
            image.cutout = cutout_webp()
            image.cutout_state = "ready"
            image.cutout_luma = 0.5
        await session.commit()


def _restamped(plan):
    tiles = [g for o in [plan["lead"], *plan["alternatives"]] for g in o["garments"]]
    assert tiles
    for tile in tiles:
        assert "variant=cutout&v=" in tile["image"], tile
        assert tile["cutout_luma"] == 0.5, tile


async def test_the_swap_response_restamps_the_cutout_urls(sessionmaker_for_test):
    ids = await planned_week(sessionmaker_for_test, 2)
    row = await row_on(sessionmaker_for_test, 1)
    assert "variant=cutout" not in lead_top(row.body)["image"]
    original = lead_top(row.body)["id"]
    pick = next(i for n, i in ids.items() if n.startswith("top") and i != original)
    await _ready_cutouts(sessionmaker_for_test)
    async with edit_client(sessionmaker_for_test) as client:
        swapped = await swap(client, 1, "top", pick)
        # The pin answers carry no plan (day, key, state only): nothing to stamp.
        pinned = await pin(client, 1)
    assert swapped.status_code == pinned.status_code == 200
    assert "plan" not in pinned.json()
    _restamped(swapped.json()["plan"])
    # The stored body keeps the URL it was made with.
    stored = (await row_on(sessionmaker_for_test, 1)).body
    assert "variant=cutout" not in stored["alternatives"][0]["garments"][0]["image"]


# --- GET /week, feedback horizon, Try now's follow-on -------------------------


async def test_the_week_read_carries_usual_edit_until_and_the_budget(
    sessionmaker_for_test,
):
    await seed_week(sessionmaker_for_test)
    async with edit_client(sessionmaker_for_test) as client:
        await client.put(f"/api/closet/days/{iso(1)}", json={"occasion": "weekend"})
        body = (await client.get("/api/closet/week")).json()
    assert body["edit_until"] == iso(14) and body["plan_budget"] == 4
    wednesday = next(d for d in body["days"] if d["day"] == iso(1))
    assert wednesday["occasion"] == "weekend"
    assert wednesday["usual"] == {"occasion": "office", "bike": False}
    assert all(set(d["usual"]) == {"occasion", "bike"} for d in body["days"])


@pytest.mark.parametrize("offset, status", [(14, 201), (15, 422)])
async def test_feedback_reaches_fourteen_days(sessionmaker_for_test, offset, status):
    ids = await seed_week(sessionmaker_for_test)
    async with edit_client(sessionmaker_for_test) as client:
        response = await client.post(
            "/api/closet/feedback",
            json={"garment_id": ids["top 0"], "kind": "not_today", "day": iso(offset)},
        )
    assert response.status_code == status


async def test_try_now_with_a_target_moves_a_later_day_it_now_repeats(
    sessionmaker_for_test,
):
    await planned_week(sessionmaker_for_test)
    friday_top = lead_top((await row_on(sessionmaker_for_test, 3)).body)["id"]
    target = {"day": iso(1), "occasion": "office", "bike": False}

    names = {i: n for n, i in (await _names(sessionmaker_for_test)).items()}
    provider = FakeProvider(
        lambda prompt: pick_top(prompt, names[friday_top]),
    )
    async with client_for(sessionmaker_for_test, provider) as client:
        # today is waiting too, but the body names Wednesday: drained first
        ranked = (await client.post("/api/closet/plans/queue/run", json=target)).json()
    assert ranked["ranked"] == 1 and ranked["moved"][:1] == [iso(3)]
    assert (await row_on(sessionmaker_for_test, 1)).body["ranked_by"] == "model"
    assert lead_top((await row_on(sessionmaker_for_test, 3)).body)["id"] != friday_top


async def _names(factory):
    async with factory() as session:
        found = await session.scalars(select(Garment))
        return {g.name: str(g.id) for g in found}


def pick_top(prompt, top_name):
    index = numbers(prompt)

    def first(*candidates):
        return next(index[n] for n in candidates if n in index)

    lead = [
        first("wool coat"),
        first("grey sweater"),
        index[top_name],
        first("chinos", "grey trousers"),
        first("brown boots", "sneakers"),
    ]
    return {"outfits": [{"indices": lead, "reason": "Fits the day."}]}


async def test_try_now_without_a_body_moves_nothing(sessionmaker_for_test):
    await planned_week(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test, answers()) as client:
        ranked = (await client.post("/api/closet/plans/queue/run")).json()
    assert ranked["moved"] == []


async def test_week_routes_are_401_signed_out(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test, signed_in=False) as client:
        assert (
            await client.post(
                f"/api/closet/plans/{iso(1)}/swap",
                json={
                    "slot": "top",
                    "garment_id": "00000000-0000-4000-8000-000000000001",
                },
            )
        ).status_code == 401
        assert (
            await client.get(f"/api/closet/candidates?slot=top&day={iso(1)}")
        ).status_code == 401


# --- the frontend's fixture ---------------------------------------------------

EDIT_FIXTURE = Path(__file__).parent / "fixtures" / "week_edit.json"


async def edit_fixture_text(factory) -> str:
    """One real response each for a fill, a redo, a swap and the week read,
    from one seeded week. Task 3's `weekEditFixture.js` copies it."""
    from tests.test_closet_week_read import normalised

    ids = await seed_week(factory)
    async with edit_client(factory) as client:
        await week(client, 0, 3)
        filled = (await week(client, 0, 4, "fill")).json()
        redone = (await week(client, 1, 1, "redo")).json()
        used = lead_top(filled["days"][1]["plan"])["id"]
        pick = next(i for n, i in ids.items() if n.startswith("top") and i != used)
        swapped = (await swap(client, 1, "top", pick)).json()
        read = (await client.get("/api/closet/week")).json()
    return normalised(
        {"fill": filled, "redo": redone, "swap": swapped, "week_read": read}
    )


async def test_the_edit_fixture_matches_the_routes(sessionmaker_for_test):
    """Drift fails here. To refresh it, run the writer below
    (WRITE_WEEK_EDIT_FIXTURE=1)."""
    assert await edit_fixture_text(sessionmaker_for_test) == EDIT_FIXTURE.read_text()


@pytest.mark.skipif(
    not os.environ.get("WRITE_WEEK_EDIT_FIXTURE"), reason="a writer, not a check"
)
async def test_write_the_edit_fixture(sessionmaker_for_test):
    EDIT_FIXTURE.write_text(await edit_fixture_text(sessionmaker_for_test))


async def test_a_swap_that_removes_the_build_around_piece_clears_the_lock(
    sessionmaker_for_test,
):
    ids = await planned_week(sessionmaker_for_test, 2)
    row = await row_on(sessionmaker_for_test, 1)
    original = lead_top(row.body)["id"]
    await edit_row(sessionmaker_for_test, 1, body={**row.body, "lock": original})
    pick = next(i for n, i in ids.items() if n.startswith("top") and i != original)
    async with edit_client(sessionmaker_for_test) as client:
        swapped = (await swap(client, 1, "top", pick)).json()["plan"]
    assert swapped["lock"] is None
    assert (await row_on(sessionmaker_for_test, 1)).body["lock"] is None


async def test_fill_keeps_a_later_day_and_plans_a_stale_early_day_around_it(
    sessionmaker_for_test,
):
    """The look-ahead reserve holds the kept day's top, so the early day
    that is planned again does not repeat it; and when the day is kept and
    does repeat an earlier day, it says so."""
    await seed_week(sessionmaker_for_test)
    gone = await packed_piece(sessionmaker_for_test)
    async with edit_client(sessionmaker_for_test) as client:
        await week(client, 0, 3)
    early = await row_on(sessionmaker_for_test, 0)
    late = await row_on(sessionmaker_for_test, 2)
    # Day 2 holds the top day 0 would plan again; day 0 goes stale.
    late_top = lead_top(early.body)["id"]
    await edit_row(sessionmaker_for_test, 2, body=with_top(late.body, late_top))
    late = await row_on(sessionmaker_for_test, 2)
    await edit_row(sessionmaker_for_test, 0, body=with_top(early.body, gone))
    async with edit_client(sessionmaker_for_test) as client:
        response = (await week(client, 0, 3, "fill")).json()
    early_after = await row_on(sessionmaker_for_test, 0)
    assert late_top not in tops_of(early_after.body)
    assert (await row_on(sessionmaker_for_test, 2)).body == late.body
    assert response["queued"] == [iso(0)]


async def test_a_kept_day_that_repeats_an_earlier_one_carries_the_note(
    sessionmaker_for_test,
):
    await seed_week(sessionmaker_for_test)
    async with edit_client(sessionmaker_for_test) as client:
        await week(client, 0, 3)
    first = await row_on(sessionmaker_for_test, 0)
    late = await row_on(sessionmaker_for_test, 2)
    # Force the repeat: day 2 now has day 0's top (both valid, both kept).
    await edit_row(
        sessionmaker_for_test, 2, body=with_top(late.body, lead_top(first.body)["id"])
    )
    for mode in ("fill", "redo"):
        async with edit_client(sessionmaker_for_test) as client:
            await week(client, 0, 3, mode)
        row = await row_on(sessionmaker_for_test, 2)
        assert row.body["notes"] == [f"Repeats the top from {DAY:%A}"], mode
