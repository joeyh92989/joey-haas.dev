"""core/deps.py and core/clocks.py (#1103): each helper, and the 409 texts."""

import asyncio
import inspect
from datetime import date, datetime

import pytest
from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.testclient import TestClient
from sqlalchemy import select, text

from core import clocks
from core.deps import (
    get_session,
    get_session_factory,
    make_get_session,
    put_setting,
    require_lock,
    state_of,
)
from models import ClosetSetting, IntakeSetting

pytestmark = pytest.mark.asyncio


class FakeSession:
    closed = False

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        self.closed = True


async def test_get_session_reads_the_factory_from_app_state():
    made: list[FakeSession] = []

    def factory():
        made.append(FakeSession())
        return made[-1]

    app = FastAPI()
    app.state.session_factory = factory

    @app.get("/probe")
    async def probe(session=Depends(get_session)) -> dict:
        return {"is_fake": isinstance(session, FakeSession)}

    with TestClient(app) as client:
        assert client.get("/probe").json() == {"is_fake": True}
    assert len(made) == 1 and made[0].closed
    assert "request" in inspect.signature(get_session_factory).parameters


async def test_make_get_session_yields_then_closes():
    made = FakeSession()
    dependency = make_get_session(lambda: made)  # pyright: ignore[reportArgumentType]
    assert inspect.isasyncgenfunction(dependency)
    assert not inspect.signature(dependency).parameters
    generator = dependency()
    assert await generator.__anext__() is made
    assert not made.closed
    with pytest.raises(StopAsyncIteration):
        await generator.__anext__()
    assert made.closed


async def test_require_lock_raises_409_with_the_detail_when_held():
    lock = asyncio.Lock()
    require_lock(lock, detail="Planning is already running")
    async with lock:
        with pytest.raises(HTTPException) as caught:
            require_lock(lock, detail="Planning is already running")
    assert caught.value.status_code == 409
    assert caught.value.detail == "Planning is already running"
    require_lock(lock, detail="Planning is already running")


@pytest.mark.parametrize("model", [ClosetSetting, IntakeSetting])
async def test_put_setting_inserts_then_updates_and_refreshes_updated_at(
    sessionmaker_for_test, model
):
    async with sessionmaker_for_test() as session:
        await put_setting(session, model, "probe", {"n": 1})
        await session.commit()
        first = await session.scalar(select(model).where(model.key == "probe"))
        assert first is not None and first.value == {"n": 1}
        stamp = first.updated_at
        await session.execute(
            text(f"UPDATE {model.__tablename__} SET updated_at = :old"),
            {"old": datetime(2020, 1, 1, tzinfo=stamp.tzinfo)},
        )
        await session.commit()

    async with sessionmaker_for_test() as session:
        await put_setting(session, model, "probe", {"n": 2})
        await put_setting(session, model, "other", {"n": 3})
        await session.commit()
        rows = {row.key: row for row in (await session.scalars(select(model))).all()}
        assert set(rows) == {"probe", "other"}
        assert rows["probe"].value == {"n": 2}
        assert rows["probe"].updated_at > datetime(2021, 1, 1, tzinfo=stamp.tzinfo)


async def test_owner_today_is_a_date_and_closet_routes_still_exposes_it():
    from closet.wardrobe import garment_out

    assert isinstance(clocks.owner_today(), date)
    assert garment_out.owner_today is clocks.owner_today


@pytest.mark.parametrize(
    ("path", "text_"),
    [
        ("comics/routes.py", "A refresh is already running"),
        ("recommendations_routes.py", "A refresh is already running"),
        ("physical_routes.py", "A refresh is already running"),
        ("weather_routes.py", "A refresh is already running"),
        ("closet/today/plans.py", "Planning is already running"),
        ("closet/wardrobe/tagging.py", "Tagging is already running"),
        ("closet/review_routes.py", "Opinions are already running"),
        ("intake/routes.py", "The intake nightly is already running"),
    ],
)
async def test_each_router_keeps_its_409_text(path, text_):
    from pathlib import Path

    source = (Path(__file__).resolve().parent.parent / path).read_text()
    assert f'detail="{text_}"' in source
    assert "require_lock(" in source
    assert ".locked():" not in source


async def test_state_of_reads_app_state_and_names_the_installer_when_missing():
    app = FastAPI()
    seen: dict[str, object] = {}

    @app.get("/probe")
    async def probe(request: Request) -> dict:
        try:
            seen["value"] = state_of(request, "thing", "thing.install(app, ...)")
        except RuntimeError as error:
            seen["error"] = str(error)
        return {}

    client = TestClient(app)
    client.get("/probe")
    assert seen["error"] == (
        "app.state.thing is not set: thing.install(app, ...) was not called"
    )
    app.state.thing = 7
    client.get("/probe")
    assert seen["value"] == 7
