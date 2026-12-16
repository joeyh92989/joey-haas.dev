"""Shared request plumbing: the DB session, the 409 job lock and the settings upsert.

`get_session` and `get_session_factory` read the session factory `main.py` puts
on `app.state`, for routers that take it from the request. A router still built
as a closure over its factory uses `make_get_session(factory)` instead; the
function it returns takes no parameters, so the OpenAPI document is the same.
"""

import asyncio
from collections.abc import AsyncIterator, Callable
from typing import Any

from fastapi import HTTPException, Request
from sqlalchemy import func
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from models import ClosetSetting, IntakeSetting


def state_of(request: Request, name: str, installer: str) -> Any:
    """`request.app.state.<name>`, or a `RuntimeError` naming `installer`.

    The one place a dependency reads `app.state`, so a router used without its
    install call fails with the call to make, not an `AttributeError`."""
    try:
        return getattr(request.app.state, name)
    except AttributeError:
        raise RuntimeError(
            f"app.state.{name} is not set: {installer} was not called"
        ) from None


def get_session_factory(request: Request) -> async_sessionmaker[AsyncSession]:
    """The process's session factory, as `main.py` set it on the app."""
    return state_of(request, "session_factory", "the session factory setup in main.py")


async def get_session(request: Request) -> AsyncIterator[AsyncSession]:
    """One session per request, closed when the response is done."""
    async with get_session_factory(request)() as session:
        yield session


def make_get_session(
    factory: async_sessionmaker[AsyncSession],
) -> Callable[[], AsyncIterator[AsyncSession]]:
    """A `get_session` dependency bound to `factory`, with no parameters."""

    async def get_session() -> AsyncIterator[AsyncSession]:
        async with factory() as session:
            yield session

    return get_session


def require_lock(lock: asyncio.Lock, *, detail: str) -> None:
    """Raise a 409 with `detail` while `lock` is held; return when it is free."""
    if lock.locked():
        raise HTTPException(status_code=409, detail=detail)


async def put_setting(
    session: AsyncSession,
    model: type[ClosetSetting] | type[IntakeSetting],
    key: str,
    value: Any,
) -> None:
    """Insert or replace one settings blob, stamping `updated_at`. Does not commit."""
    await session.execute(
        insert(model)
        .values(key=key, value=value)
        .on_conflict_do_update(
            index_elements=[model.key],
            set_={"value": value, "updated_at": func.now()},
        )
    )
