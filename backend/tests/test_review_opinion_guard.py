"""The opinion job's model call runs with no session open (#1107, #645).

`opinion_job` reads the deck in one session, closes it, asks the model, and
writes in another. The #645 guard (tests/transaction_guard_support.py) fails
any `complete_json` that runs while an app session holds a transaction; the
first test proves the real job passes, the second proves the guard would catch
a job that kept a session across the call.
"""

import pytest
from sqlalchemy import text

from closet import review_routes as closet_review_routes
from tests.test_closet_review import FakeProvider, client_for, opinion_for, seed

pytestmark = pytest.mark.asyncio


async def test_the_real_job_calls_the_model_with_no_session_open(
    sessionmaker_for_test, transaction_guard
):
    await seed(sessionmaker_for_test)
    provider = FakeProvider(opinion_for(("never worn", "Too loud.")))
    async with client_for(sessionmaker_for_test, provider) as client:
        run = (await client.post("/api/closet/jobs/opinion")).json()
    assert run["state"] == "ok"
    assert provider.calls
    assert transaction_guard.violations == []


async def test_the_guard_fails_a_model_call_made_inside_a_session(
    sessionmaker_for_test, transaction_guard, monkeypatch
):
    await seed(sessionmaker_for_test)
    real_ask = closet_review_routes.ask

    async def ask_inside_a_session(prompt, deps):
        # What the job would be doing if it kept its read session open.
        async with sessionmaker_for_test() as session:
            await session.execute(text("select 1"))
            assert session.in_transaction()
            return await real_ask(prompt, deps)

    monkeypatch.setattr(closet_review_routes, "ask", ask_inside_a_session)
    provider = FakeProvider(opinion_for(("never worn", "Too loud.")))
    async with client_for(sessionmaker_for_test, provider) as client:
        await client.post("/api/closet/jobs/opinion")
    assert len(transaction_guard.violations) == 1
    assert "complete_json" in transaction_guard.violations[0]
    transaction_guard.violations.clear()
