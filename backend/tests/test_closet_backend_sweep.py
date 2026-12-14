"""Closet backend sweep (#935, #936, #937, #965, #966): event-loop offload, the
pin route's guards, the week read's query budget, the wore lock order, and the
resolver's log line."""

from __future__ import annotations

import asyncio
import logging
import threading

import pytest
from sqlalchemy import event, select

import closet_resolver
import closet_routes
import closet_today_routes
from models import OutfitPlan, OutfitPlanState
from tests.test_closet_routes import client_for as closet_client_for
from tests.test_closet_routes import photos
from tests.test_closet_today import _webp, client_for, seed
from tests.test_closet_week import pin, plan_week, seed_week
from tests.test_closet_week_read import read_client, seed_the_week

pytestmark = pytest.mark.asyncio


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
    on_loop = _record_threads(monkeypatch, closet_routes, "resize_webp")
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
    on_loop = _record_threads(monkeypatch, closet_routes, "read_capped")
    async with closet_client_for(sessionmaker_for_test) as client:
        made = await client.post("/api/closet/garments/photos", files=photos(1))
    assert made.status_code in (200, 201)
    assert on_loop == [False]


async def test_a_match_photo_is_read_off_the_event_loop(
    sessionmaker_for_test, monkeypatch
):
    on_loop = _record_threads(monkeypatch, closet_today_routes, "read_capped")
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
    real = closet_today_routes.require_active

    async def slow(session, found):
        nonlocal entered
        entered += 1
        await release.wait()
        return await real(session, found)

    monkeypatch.setattr(closet_today_routes, "require_active", slow)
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
    with caplog.at_level(logging.WARNING, logger="closet_resolver"):
        found = await closet_resolver.resolve(
            "https://shop.test/products/t?token=SECRET", fetcher=object()
        )
    assert found.code == "unreadable"
    assert "shop.test" in caplog.text and "RuntimeError" in caplog.text
    assert "SECRET" not in caplog.text
    assert all(r.exc_info is None for r in caplog.records)


# --- #982 (part): a weekly run resizes each piece's photo once ------------------


async def test_a_weekly_run_resizes_each_photo_once(sessionmaker_for_test, monkeypatch):
    from tests.test_closet_week_job import WeekProvider, week_client

    sized: list[bytes] = []
    real = closet_today_routes.resize_webp

    def counting(webp, *args, **kwargs):
        sized.append(webp)
        return real(webp, *args, **kwargs)

    monkeypatch.setattr(closet_today_routes, "resize_webp", counting)
    ids = await seed_week(sessionmaker_for_test)
    provider = WeekProvider()
    async with week_client(sessionmaker_for_test, provider) as client:
        assert (await client.post("/api/closet/jobs/week")).status_code == 200
    assert sized  # the photos did go out
    assert len(sized) <= len(ids)
