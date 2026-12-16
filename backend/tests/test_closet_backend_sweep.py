"""Closet backend sweep (#935, #936, #937, #965, #966): event-loop offload, the
pin route's guards, the week read's query budget, the wore lock order, and the
resolver's log line."""

from __future__ import annotations

import asyncio
import logging
import threading
import uuid
from datetime import timedelta

import pytest
from sqlalchemy import delete, event, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from closet import resolver as closet_resolver
from closet import snapshot as closet_snapshot
from closet.today import facts as today_facts
from closet.today import feedback as today_feedback
from closet.today import match as today_match
from closet.today import plan as today_plan
from closet.today import plans as today_plans
from closet.today import reading as today_reading
from closet.today import today as today_today
from closet.today import wore as today_wore
from closet.wardrobe import photos as wardrobe_photos
from closet.wardrobe import uploads as wardrobe_uploads
from llm import LLMError
from models import (
    ClosetDayOverride,
    Garment,
    GarmentStatus,
    OutfitPlan,
    OutfitPlanQueue,
    OutfitPlanState,
)
from tests.test_closet_routes import client_for as closet_client_for
from tests.test_closet_routes import photos
from tests.test_closet_today import DAY as DAY_TODAY
from tests.test_closet_today import FakeProvider, _webp, client_for, seed
from tests.test_closet_week import iso, pack_all, pin, plan_week, seed_week
from tests.test_closet_week_job import START as WEEK_START
from tests.test_closet_week_job import WeekProvider, week_client
from tests.test_closet_week_read import read_client, seed_the_week

pytestmark = pytest.mark.asyncio

# #1113: a patch must land on every module that reads the name (each does
# `from ... import name`), not on the module that defines it.
READERS = {
    "load_pieces": (today_reading, today_plan, today_plans),
    "feedback_in_force": (
        today_reading,
        today_facts,
        today_feedback,
        today_plan,
        today_plans,
    ),
    "require_active": (today_reading, today_today, today_wore),
    "resize_webp": (today_reading,),
}


def patch_readers(monkeypatch, name, replacement):
    """Replace `name` in every Today module that reads it."""
    for module in READERS[name]:
        monkeypatch.setattr(module, name, replacement)


# --- #935: blocking work runs off the event loop ------------------------------


def _record_threads(monkeypatch, module, name):
    """Wrap `module.name` so each call notes whether it ran on the loop thread."""
    real = getattr(module, name)
    loop_thread = threading.current_thread()
    on_loop: list[bool] = []

    def wrapper(*args, **kwargs):
        on_loop.append(threading.current_thread() is loop_thread)
        return real(*args, **kwargs)

    monkeypatch.setattr(module, name, wrapper)
    return on_loop


async def test_the_thumb_rendition_is_made_off_the_event_loop(
    sessionmaker_for_test, monkeypatch
):
    on_loop = _record_threads(monkeypatch, wardrobe_photos, "resize_webp")
    async with closet_client_for(sessionmaker_for_test) as client:
        made = (
            await client.post("/api/closet/garments/photos", files=photos(1))
        ).json()
        on_loop.clear()
        thumb = await client.get(made["garments"][0]["image"], params={"size": "thumb"})
    assert thumb.status_code == 200
    assert on_loop == [False]


async def test_a_batch_upload_reads_its_file_off_the_event_loop(
    sessionmaker_for_test, monkeypatch
):
    on_loop = _record_threads(monkeypatch, wardrobe_uploads, "read_capped")
    async with closet_client_for(sessionmaker_for_test) as client:
        made = await client.post("/api/closet/garments/photos", files=photos(1))
    assert made.status_code in (200, 201)
    assert on_loop == [False]


async def test_a_match_photo_is_read_off_the_event_loop(
    sessionmaker_for_test, monkeypatch
):
    on_loop = _record_threads(monkeypatch, today_match, "read_capped")
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        await client.post(
            "/api/closet/match",
            files={"photo": ("shirt.webp", _webp(), "image/webp")},
        )
    assert on_loop == [False]


# --- #936: the pin route's guards -------------------------------------------


@pytest.mark.parametrize("offset", [-1, 15])
async def test_pin_refuses_a_day_outside_today_to_14_days_ahead(
    sessionmaker_for_test, offset
):
    await seed_week(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        refused = await pin(client, offset)
    assert refused.status_code == 422


async def test_pin_is_409_while_the_planner_holds_the_job_lock(sessionmaker_for_test):
    await seed_week(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        await plan_week(client, 0, 1)
    lock = asyncio.Lock()
    async with lock, read_client(sessionmaker_for_test, lock=lock) as client:
        busy = await pin(client, 0)
    assert busy.status_code == 409
    async with sessionmaker_for_test() as session:
        row = (await session.scalars(select(OutfitPlan))).one()
    assert row.state == OutfitPlanState.PROJECTED


async def test_pin_reads_the_plan_row_with_a_row_lock(sessionmaker_for_test):
    await seed_week(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        await plan_week(client, 0, 1)
        seen: list[str] = []
        engine = sessionmaker_for_test.kw["bind"].sync_engine

        def record(conn, cursor, statement, *_):
            seen.append(statement)

        event.listen(engine, "before_cursor_execute", record)
        try:
            assert (await pin(client, 0)).status_code == 200
        finally:
            event.remove(engine, "before_cursor_execute", record)
    plan_reads = [s for s in seen if "FROM outfit_plans" in s and "SELECT" in s]
    assert plan_reads and all("FOR UPDATE" in s for s in plan_reads)


# --- #937: the week read's query count does not grow with the days ------------


async def test_the_week_read_runs_a_constant_number_of_queries(sessionmaker_for_test):
    await seed_the_week(sessionmaker_for_test)
    seen: list[str] = []
    engine = sessionmaker_for_test.kw["bind"].sync_engine

    def record(conn, cursor, statement, *_):
        seen.append(statement)

    event.listen(engine, "before_cursor_execute", record)
    try:
        async with read_client(sessionmaker_for_test) as client:
            assert (await client.get("/api/closet/week")).status_code == 200
    finally:
        event.remove(engine, "before_cursor_execute", record)
    assert len(seen) <= 10, seen


# --- #965: wore_lock is taken before any database work -------------------------


async def test_wore_waits_for_its_lock_before_opening_a_transaction(
    sessionmaker_for_test, monkeypatch
):
    ids = await seed(sessionmaker_for_test)
    entered = 0
    release = asyncio.Event()
    real = today_reading.require_active

    async def slow(session, found):
        nonlocal entered
        entered += 1
        await release.wait()
        return await real(session, found)

    patch_readers(monkeypatch, "require_active", slow)
    body = {
        "occasion": "office",
        "bike": False,
        "source": "planned",
        "garments": [{"slot": "top", "id": ids["navy oxford"]}],
    }
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        first = asyncio.create_task(client.post("/api/closet/wore", json=body))
        second = asyncio.create_task(client.post("/api/closet/wore", json=body))
        await asyncio.sleep(0.5)
        waiting = entered
        release.set()
        results = await asyncio.gather(first, second)
    assert waiting == 1  # the second request is still queued on the lock
    assert [r.status_code for r in results] == [201, 201]


# --- #966: an unexpected resolver failure is logged ----------------------------


async def test_an_unexpected_resolver_error_is_logged_without_the_query(
    monkeypatch, caplog
):
    async def explode(url, fetcher):
        raise RuntimeError("failed for https://shop.test/p?key=SECRET")

    monkeypatch.setattr(closet_resolver, "_resolve", explode)
    with caplog.at_level(logging.WARNING, logger="closet.resolver"):
        found = await closet_resolver.resolve(
            "https://shop.test/products/t?token=SECRET",
            fetcher=closet_resolver.Fetcher(),
        )
    assert found.code == "unreadable"
    assert "shop.test" in caplog.text and "RuntimeError" in caplog.text
    assert "SECRET" not in caplog.text
    assert all(r.exc_info is None for r in caplog.records)


# --- #982 (part): a weekly run resizes each piece's photo once ------------------


async def test_a_weekly_run_resizes_each_photo_once(sessionmaker_for_test, monkeypatch):
    from tests.test_closet_week_job import WeekProvider, week_client

    sized: list[bytes] = []
    real = today_reading.resize_webp

    def counting(webp, *args, **kwargs):
        sized.append(webp)
        return real(webp, *args, **kwargs)

    patch_readers(monkeypatch, "resize_webp", counting)
    ids = await seed_week(sessionmaker_for_test)
    provider = WeekProvider()
    async with week_client(sessionmaker_for_test, provider) as client:
        assert (await client.post("/api/closet/jobs/week")).status_code == 200
    assert sized  # the photos did go out
    assert len(sized) <= len(ids)


# --- #1026, #1027: swap and day overrides lock the plan row --------------------


def _record_statements(factory):
    seen: list[str] = []
    engine = factory.kw["bind"].sync_engine

    def record(conn, cursor, statement, *_):
        seen.append(statement)

    event.listen(engine, "before_cursor_execute", record)
    return seen, lambda: event.remove(engine, "before_cursor_execute", record)


def _plan_reads(seen: list[str]) -> list[str]:
    return [s for s in seen if "FROM outfit_plans" in s and "SELECT" in s]


def _wore_body(ids: dict[str, str]) -> dict:
    return {
        "occasion": "office",
        "bike": False,
        "source": "planned",
        "garments": [
            {"slot": "top", "id": ids["top 0"]},
            {"slot": "bottom", "id": ids["chinos"]},
            {"slot": "shoes", "id": ids["sneakers"]},
        ],
    }


async def _today_row(factory) -> OutfitPlan:
    async with factory() as session:
        return (
            await session.scalars(select(OutfitPlan).where(OutfitPlan.day == DAY_TODAY))
        ).one()


async def _until_blocked_or_done(factory, task) -> None:
    """Wait until `task` has finished or a backend of this database waits on a
    plan row lock: either the race already ran unguarded, or the lock holds."""
    for _ in range(200):
        if task.done():
            return
        async with factory() as session:
            waiting = await session.scalar(
                text(
                    "SELECT count(*) FROM pg_stat_activity WHERE datname ="
                    " current_database() AND wait_event_type = 'Lock'"
                    " AND query LIKE '%FROM outfit_plans%FOR UPDATE%'"
                )
            )
        if waiting:
            return
        await asyncio.sleep(0.05)
    raise AssertionError("the request neither finished nor waited on a lock")


async def _seed_override(factory, occasion: str) -> None:
    async with factory() as session:
        session.add(ClosetDayOverride(day=DAY_TODAY, occasion=occasion, bike=None))
        await session.commit()


async def _other_top(factory, ids: dict[str, str]) -> str:
    row = await _today_row(factory)
    current = next(g["id"] for g in row.body["lead"]["garments"] if g["slot"] == "top")
    return next(i for n, i in ids.items() if n.startswith("top") and i != current)


async def test_swap_reads_the_plan_row_with_a_row_lock(sessionmaker_for_test):
    ids = await seed_week(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        await plan_week(client, 0, 1)
        pick = await _other_top(sessionmaker_for_test, ids)
        seen, stop = _record_statements(sessionmaker_for_test)
        try:
            swapped = await client.post(
                f"/api/closet/plans/{iso(0)}/swap",
                json={"slot": "top", "garment_id": pick},
            )
        finally:
            stop()
    assert swapped.status_code == 200
    # follow_on reads later days after the commit; the swap's own read is the first.
    reads = _plan_reads(seen)
    assert reads and "FOR UPDATE" in reads[0]


async def test_a_wore_during_a_swap_is_kept(sessionmaker_for_test, monkeypatch):
    ids = await seed_week(sessionmaker_for_test)
    release = asyncio.Event()
    entered = asyncio.Event()
    real = today_reading.feedback_in_force

    async def slow(session, day, occasion):
        entered.set()
        await release.wait()
        return await real(session, day, occasion)

    async with client_for(sessionmaker_for_test, no_model=True) as client:
        await plan_week(client, 0, 1)
        pick = await _other_top(sessionmaker_for_test, ids)
        patch_readers(monkeypatch, "feedback_in_force", slow)
        swap = asyncio.create_task(
            client.post(
                f"/api/closet/plans/{iso(0)}/swap",
                json={"slot": "top", "garment_id": pick},
            )
        )
        await asyncio.wait_for(entered.wait(), 5)
        wore = asyncio.create_task(
            client.post("/api/closet/wore", json=_wore_body(ids))
        )
        await _until_blocked_or_done(sessionmaker_for_test, wore)
        release.set()
        swapped, worn = await asyncio.gather(swap, wore)
    assert worn.status_code == 201
    assert swapped.status_code == 200
    row = await _today_row(sessionmaker_for_test)
    assert row.state == OutfitPlanState.WORN
    assert row.body["worn_garments"] == [g["id"] for g in _wore_body(ids)["garments"]]


@pytest.mark.parametrize("method", ["put", "delete"])
async def test_day_override_routes_are_409_while_the_planner_holds_the_job_lock(
    sessionmaker_for_test, method
):
    await seed_week(sessionmaker_for_test)
    if method == "delete":
        await _seed_override(sessionmaker_for_test, "weekend")
    lock = asyncio.Lock()
    async with lock, read_client(sessionmaker_for_test, lock=lock) as client:
        if method == "put":
            busy = await client.put(
                f"/api/closet/days/{iso(0)}", json={"occasion": "weekend"}
            )
        else:
            busy = await client.delete(f"/api/closet/days/{iso(0)}")
    assert busy.status_code == 409
    async with sessionmaker_for_test() as session:
        kept = [r.occasion for r in await session.scalars(select(ClosetDayOverride))]
    assert kept == ([] if method == "put" else ["weekend"])


async def test_a_day_override_reads_the_old_plan_row_with_a_row_lock(
    sessionmaker_for_test,
):
    await seed_week(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        await plan_week(client, 0, 1)
        seen, stop = _record_statements(sessionmaker_for_test)
        try:
            moved = await client.put(
                f"/api/closet/days/{iso(0)}", json={"occasion": "weekend"}
            )
        finally:
            stop()
    assert moved.status_code == 200
    reads = _plan_reads(seen)
    assert reads and all("FOR UPDATE" in s for s in reads)


@pytest.mark.parametrize("method", ["put", "delete"])
async def test_a_day_override_waits_for_a_wore_and_then_refuses(
    sessionmaker_for_test, monkeypatch, method
):
    ids = await seed_week(sessionmaker_for_test)
    if method == "delete":  # today is planned as weekend; clearing moves it back
        await _seed_override(sessionmaker_for_test, "weekend")
    release = asyncio.Event()
    entered = asyncio.Event()
    real = today_reading.require_active

    async def slow(session, found):
        entered.set()
        await release.wait()
        return await real(session, found)

    async with client_for(sessionmaker_for_test, no_model=True) as client:
        await plan_week(client, 0, 1)
        patch_readers(monkeypatch, "require_active", slow)
        wore = asyncio.create_task(
            client.post("/api/closet/wore", json=_wore_body(ids))
        )
        await asyncio.wait_for(entered.wait(), 5)
        put = asyncio.create_task(
            client.put(f"/api/closet/days/{iso(0)}", json={"occasion": "weekend"})
            if method == "put"
            else client.delete(f"/api/closet/days/{iso(0)}")
        )
        await asyncio.sleep(0.5)
        finished_early = put.done()
        release.set()
        worn, moved = await asyncio.gather(wore, put)
    assert not finished_early  # the override waited for the wore
    assert worn.status_code == 201
    assert moved.status_code == 409
    async with sessionmaker_for_test() as session:
        kept = [r.occasion for r in await session.scalars(select(ClosetDayOverride))]
    assert kept == ([] if method == "put" else ["weekend"])
    assert (await _today_row(sessionmaker_for_test)).state == OutfitPlanState.WORN


# --- #1123: Today's unpin path vs a concurrent Wore this ----------------------


async def _pause_in_the_plan(monkeypatch):
    """Pause the first `load_pieces` call (inside `make_plan`, after the stale
    check), and return the events: `entered`, and `release` to let it go."""
    entered, release = asyncio.Event(), asyncio.Event()
    real = today_reading.load_pieces
    first = []

    async def slow(*args, **kwargs):
        if not first:
            first.append(1)
            entered.set()
            await release.wait()
        return await real(*args, **kwargs)

    patch_readers(monkeypatch, "load_pieces", slow)
    return entered, release


async def _settle(task) -> None:
    """Leave no background request behind a failed paused test."""
    if not task.done():
        task.cancel()
    await asyncio.gather(task, return_exceptions=True)


async def _pack_by_id(factory, garment_id: str) -> None:
    async with factory() as session:
        garment = await session.get(Garment, uuid.UUID(garment_id))
        garment.status = GarmentStatus.PACKED
        await session.commit()


async def _unpin_replan_with_a_wore(factory, monkeypatch, *, pack_everything: bool):
    """Plan today, pin it, pack the pinned lead's top; then run Today while a
    Wore this (built from another top) lands inside its plan."""
    ids = await seed_week(factory)
    async with client_for(factory, no_model=True) as client:
        await plan_week(client, 0, 1)
        await pin(client, 0)
        pinned = await _today_row(factory)
        lead_top = next(
            g["id"] for g in pinned.body["lead"]["garments"] if g["slot"] == "top"
        )
        pick = await _other_top(factory, ids)
        await _pack_by_id(factory, lead_top)
        entered, release = await _pause_in_the_plan(monkeypatch)
        today_call = asyncio.create_task(client.get("/api/closet/today"))
        try:
            await asyncio.wait_for(entered.wait(), 5)
            body = _wore_body(ids)
            body["garments"][0]["id"] = pick
            worn = await client.post("/api/closet/wore", json=body)
            assert worn.status_code == 201
            if pack_everything:
                await pack_all(factory, ids)
            release.set()
            today = await today_call
        finally:
            release.set()
            await _settle(today_call)
    return pinned, body, today


async def test_a_wore_during_todays_unpin_replan_is_kept(
    sessionmaker_for_test, monkeypatch
):
    pinned, body, today = await _unpin_replan_with_a_wore(
        sessionmaker_for_test, monkeypatch, pack_everything=False
    )
    row = await _today_row(sessionmaker_for_test)
    assert row.state == OutfitPlanState.WORN
    assert row.body["lead"] == pinned.body["lead"]
    assert row.body["worn_garments"] == [g["id"] for g in body["garments"]]
    assert today.status_code == 200
    assert today.json()["plan"] == row.body
    assert today.json()["planned_just_now"] is False


async def test_a_wore_during_todays_unpin_with_no_lead_is_kept(
    sessionmaker_for_test, monkeypatch
):
    _, body, today = await _unpin_replan_with_a_wore(
        sessionmaker_for_test, monkeypatch, pack_everything=True
    )
    row = await _today_row(sessionmaker_for_test)
    assert row.state == OutfitPlanState.WORN
    assert row.body["worn_garments"] == [g["id"] for g in body["garments"]]
    assert today.status_code == 200
    assert today.json()["plan"] == row.body
    assert today.json()["planned_just_now"] is False


async def test_store_skip_worn_spares_a_row_that_went_worn_after_its_read(
    sessionmaker_for_test, monkeypatch
):
    """No row at `store`'s locked read, then a wore-marked row appears before
    its INSERT: the upsert's conflict branch must leave that worn row alone."""
    await seed_week(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        await plan_week(client, 0, 1)
        planned = await _today_row(sessionmaker_for_test)
        async with sessionmaker_for_test() as session:
            await session.execute(delete(OutfitPlan))
            await session.commit()
        worn_body = {
            **planned.body,
            "worn_garments": [g["id"] for g in planned.body["lead"]["garments"]],
        }
        real_get = AsyncSession.get
        done = []

        async def get_then_a_wore_lands(self, entity, ident, **kwargs):
            found = await real_get(self, entity, ident, **kwargs)
            if entity is OutfitPlan and kwargs.get("with_for_update") and not done:
                done.append(1)
                assert found is None
                async with sessionmaker_for_test() as other:
                    other.add(
                        OutfitPlan(
                            day=DAY_TODAY,
                            occasion=planned.occasion,
                            bike=planned.bike,
                            body=worn_body,
                            state=OutfitPlanState.WORN,
                        )
                    )
                    await other.commit()
            return found

        monkeypatch.setattr(AsyncSession, "get", get_then_a_wore_lands)
        replanned = await plan_week(client, 0, 1)
    assert done
    assert replanned.status_code == 200
    row = await _today_row(sessionmaker_for_test)
    assert row.state == OutfitPlanState.WORN
    assert row.body == worn_body
    day = replanned.json()["days"][0]
    assert day["state"] == "worn"
    assert day["plan"] == row.body


class _PausingProvider(FakeProvider):
    """A provider whose first call waits for `release`, then fails."""

    def __init__(self):
        super().__init__()
        self.entered = asyncio.Event()
        self.release = asyncio.Event()

    async def complete_json(self, *args, **kwargs):
        self.entered.set()
        await self.release.wait()
        raise LLMError("The model did not answer")


async def _until_waiting_on_a_plan_lock(factory, task) -> None:
    """Wait until `task` is done or a backend waits on a lock in a statement on
    `outfit_plans`; fail when neither happens."""
    for _ in range(200):
        if task.done():
            return
        async with factory() as session:
            waiting = await session.scalar(
                text(
                    "SELECT count(*) FROM pg_stat_activity WHERE datname ="
                    " current_database() AND wait_event_type = 'Lock'"
                    " AND query LIKE '%outfit_plans%'"
                )
            )
        if waiting:
            return
        await asyncio.sleep(0.05)
    raise AssertionError("the request neither finished nor waited on a plan lock")


async def _lock_today_as_worn(session) -> None:
    """What a Wore this does before it commits: lock today's row, mark it worn."""
    row = await session.scalar(
        select(OutfitPlan).where(OutfitPlan.day == DAY_TODAY).with_for_update()
    )
    assert row is not None
    row.body = {**row.body, "worn_garments": ["a-wore"]}
    row.state = OutfitPlanState.WORN
    await session.flush()


async def test_a_wore_before_the_queue_write_gets_no_model_call(
    sessionmaker_for_test,
):
    """The drain's read before its call is locked too: a wore committing
    between that read and the RUNNING write used to leave the worn row a model
    call and a budget slot."""
    await seed_week(sessionmaker_for_test)
    provider = FakeProvider()
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        await plan_week(client, 0, 1)
    async with (
        client_for(sessionmaker_for_test, provider) as client,
        sessionmaker_for_test() as wore,  # a wore, mid-transaction
    ):
        await _lock_today_as_worn(wore)
        drain = asyncio.create_task(client.post("/api/closet/plans/queue/run"))
        try:
            await _until_waiting_on_a_plan_lock(sessionmaker_for_test, drain)
            await wore.commit()
            result = await drain
        finally:
            await _settle(drain)
    assert result.status_code == 200
    assert provider.calls == []
    row = await _today_row(sessionmaker_for_test)
    assert row.state == OutfitPlanState.WORN
    assert row.queue_state != OutfitPlanQueue.RUNNING
    assert row.queue_attempts == 0


async def test_a_wore_during_a_queue_call_earns_no_strike(sessionmaker_for_test):
    """A Wore this holds today's row lock while the drain's call returns: the
    drain must read the row locked, wait, and see it worn. Read plainly it saw
    a projected row, and its queue write then struck the worn one."""
    await seed_week(sessionmaker_for_test)
    provider = _PausingProvider()
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        await plan_week(client, 0, 1)
    async with client_for(sessionmaker_for_test, provider) as client:
        drain = asyncio.create_task(client.post("/api/closet/plans/queue/run"))
        try:
            await asyncio.wait_for(provider.entered.wait(), 5)
            async with sessionmaker_for_test() as wore:  # a wore, mid-transaction
                await _lock_today_as_worn(wore)
                provider.release.set()
                await _until_waiting_on_a_plan_lock(sessionmaker_for_test, drain)
                await wore.commit()
            result = await drain
        finally:
            provider.release.set()
            await _settle(drain)
    assert result.status_code == 200
    assert result.json()["struck"] == 0
    row = await _today_row(sessionmaker_for_test)
    assert row.state == OutfitPlanState.WORN
    assert row.queue_state == OutfitPlanQueue.NONE
    assert row.queue_attempts == 0


async def _week_job_with_a_patch(factory, monkeypatch, *, before_load: bool):
    """Run the week job with a weekly-pattern PATCH (Wednesday to wfh) landing
    just before, or just after, the snapshot's load."""
    real = closet_snapshot.load_snapshot
    patched = []

    async def patch() -> None:
        patched.append(1)
        async with closet_client_for(factory) as other:
            week = ["office", "office", "wfh", "office", "office", "weekend"]
            week.append("weekend")
            saved = await other.patch(
                "/api/closet/profile", json={"weekly_occasions": week}
            )
            assert saved.status_code == 200

    async def load_with_a_patch(*args, **kwargs):
        if before_load and not patched:
            await patch()
        loaded = await real(*args, **kwargs)
        if not before_load and not patched:
            await patch()
        return loaded

    monkeypatch.setattr(closet_snapshot, "load_snapshot", load_with_a_patch)
    provider = WeekProvider()
    async with week_client(factory, provider) as client:
        response = await client.post("/api/closet/jobs/week")
    assert response.status_code == 200
    assert patched
    return response.json(), provider


async def _wednesday_row(factory, occasion: str) -> OutfitPlan | None:
    async with factory() as session:
        return await session.scalar(
            select(OutfitPlan).where(
                OutfitPlan.day == WEEK_START + timedelta(days=3),
                OutfitPlan.occasion == occasion,
            )
        )


async def test_a_weekly_change_during_the_week_job_stores_every_answered_day(
    sessionmaker_for_test, monkeypatch
):
    """A weekly-pattern PATCH lands between the job's profile read and the
    snapshot's: the week is planned from the new pattern. `days_full` and
    `note` are the fix: before it, ranking used the old pattern, called that
    day "changed" and left it rule-planned. (The prompt lists the day either
    way.)"""
    await seed_week(sessionmaker_for_test)
    body, provider = await _week_job_with_a_patch(
        sessionmaker_for_test, monkeypatch, before_load=True
    )
    (prompt, _, _), *_ = provider.calls
    assert f"\n{(WEEK_START + timedelta(days=3)).isoformat()} (" in prompt
    assert (body["days_full"], body["note"]) == (7, None)
    row = await _wednesday_row(sessionmaker_for_test, "wfh")
    assert row is not None and row.body["ranked_by"] == "model"


async def test_a_first_profile_save_after_the_snapshot_does_not_change_the_runs_week(
    sessionmaker_for_test, monkeypatch
):
    """No profile row exists, and the first save lands after the snapshot
    loaded the defaults: the week was planned from the defaults, so ranking and
    the weather check must use those, not a second read that finds the save."""
    await seed_week(sessionmaker_for_test)
    body, _ = await _week_job_with_a_patch(
        sessionmaker_for_test, monkeypatch, before_load=False
    )
    assert (body["days_full"], body["note"]) == (7, None)
    row = await _wednesday_row(sessionmaker_for_test, "office")
    assert row is not None and row.body["ranked_by"] == "model"
