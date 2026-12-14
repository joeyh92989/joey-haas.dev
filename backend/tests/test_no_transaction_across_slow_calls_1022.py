"""The N64 platform ingest holds no transaction across IGDB (#1022).

`refresh-platform` reads the last run's row count, commits when its run row is
written (`guarded`), and only then calls IGDB. The probe wraps both IGDB doors
the ingest uses (the platform listing and `fetch_many`) and asserts no session
the route opened is in a transaction while they run.
"""

import pytest

from tests.physical_support import FakeIgdb, client_for
from tests.test_no_transaction_across_slow_calls import Recorder

pytestmark = pytest.mark.asyncio


class ProbedPlatformIgdb(FakeIgdb):
    def __init__(self, rec, **kwargs):
        super().__init__(**kwargs)
        self.rec = rec

    async def _query(self, body, endpoint="games"):
        self.rec.check()
        return await super()._query(body, endpoint)

    async def fetch_many(self, ids):
        self.rec.check()
        return await super().fetch_many(ids)


async def test_the_n64_ingest_holds_no_transaction_through_igdb(sessionmaker_for_test):
    rec = Recorder(sessionmaker_for_test)
    igdb = ProbedPlatformIgdb(rec)
    async with client_for(rec, igdb=igdb) as client:
        response = await client.post("/api/physical/refresh-platform?platform_id=4")
    assert response.status_code == 200, response.text
    assert response.json()["rows_seen"] > 0
    assert igdb.fetched, "no game was fetched, so the ingest never reached IGDB"
    # the listing page plus at least one fetch_many batch
    assert len(rec.held_during_calls) >= 2
    rec.assert_released()
