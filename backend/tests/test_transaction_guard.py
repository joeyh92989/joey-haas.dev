"""The global #645 guard in conftest.py: no app session holds a transaction
open while a stubbed HTTP or model call runs.

The guard is an autouse fixture, so these tests drive it directly. A violation
is raised at the call and also recorded; the fixture re-raises recorded ones at
teardown, because an app's `except Exception` could otherwise swallow it. A test
that expects a violation clears the record after asserting it.
"""

import asyncio
import contextlib
from pathlib import Path

import httpx2
import pytest
from sqlalchemy import text

from tests.transaction_guard_support import check_no_open_transaction

pytestmark = pytest.mark.asyncio

BACKEND = Path(__file__).resolve().parents[1]

# A stand-in for app code: compiled with a filename outside tests/, so a session
# made through it counts as app-opened.
_APP_SOURCE = "def open_session(factory):\n    return factory()\n"
_app = {}
exec(compile(_APP_SOURCE, str(BACKEND / "guard_fake_app.py"), "exec"), _app)


def app_session(factory):
    return _app["open_session"](factory)


def ok_client() -> httpx2.AsyncClient:
    return httpx2.AsyncClient(
        transport=httpx2.MockTransport(lambda request: httpx2.Response(200))
    )


class FakeProvider:
    async def complete_json(self, prompt, schema, images=None, **kwargs):
        return {}


async def test_open_transaction_fails_a_stubbed_http_call(
    sessionmaker_for_test, transaction_guard
):
    session = app_session(sessionmaker_for_test)
    await session.execute(text("select 1"))
    async with ok_client() as client:
        with pytest.raises(AssertionError) as caught:
            await client.get("http://service.test/x")
    message = str(caught.value)
    assert "AsyncClient.send" in message
    assert "guard_fake_app.py" in message
    await session.close()
    transaction_guard.violations.clear()


async def test_open_transaction_fails_a_fake_model_provider(
    sessionmaker_for_test, transaction_guard
):
    session = app_session(sessionmaker_for_test)
    await session.execute(text("select 1"))
    with pytest.raises(AssertionError) as caught:
        await FakeProvider().complete_json("p", {})
    assert "complete_json" in str(caught.value)
    assert "guard_fake_app.py" in str(caught.value)
    await session.close()
    transaction_guard.violations.clear()


async def test_violation_swallowed_by_the_app_still_fails_the_test(
    sessionmaker_for_test, transaction_guard
):
    session = app_session(sessionmaker_for_test)
    await session.execute(text("select 1"))
    with contextlib.suppress(Exception):
        await FakeProvider().complete_json("p", {})
    assert len(transaction_guard.violations) == 1
    await session.close()
    transaction_guard.violations.clear()


async def test_released_session_passes(sessionmaker_for_test):
    session = app_session(sessionmaker_for_test)
    await session.execute(text("select 1"))
    await session.commit()
    async with ok_client() as client:
        await client.get("http://service.test/x")
    await FakeProvider().complete_json("p", {})
    await session.close()


async def test_helper_checks_calls_that_replace_a_whole_layer(
    sessionmaker_for_test, transaction_guard
):
    session = app_session(sessionmaker_for_test)
    await session.execute(text("select 1"))
    with pytest.raises(AssertionError, match=r"igdb\.upcoming"):
        check_no_open_transaction("igdb.upcoming")
    await session.rollback()
    check_no_open_transaction("igdb.upcoming")
    await session.close()
    transaction_guard.violations.clear()


@pytest.mark.allow_open_transaction
async def test_marker_opts_out(sessionmaker_for_test):
    session = app_session(sessionmaker_for_test)
    await session.execute(text("select 1"))
    async with ok_client() as client:
        await client.get("http://service.test/x")
    await FakeProvider().complete_json("p", {})
    await session.close()


async def test_a_session_the_test_holds_open_is_ignored(sessionmaker_for_test):
    session = sessionmaker_for_test()
    await session.execute(text("select 1"))
    assert session.in_transaction()
    async with ok_client() as client:
        await client.get("http://service.test/x")
    await FakeProvider().complete_json("p", {})
    await session.close()


async def test_a_gather_child_inherits_the_parents_open_session(
    sessionmaker_for_test, transaction_guard
):
    session = app_session(sessionmaker_for_test)
    await session.execute(text("select 1"))

    async def child():
        await FakeProvider().complete_json("p", {})

    with pytest.raises(AssertionError, match=r"guard_fake_app\.py"):
        await asyncio.gather(child())
    await session.close()
    transaction_guard.violations.clear()
