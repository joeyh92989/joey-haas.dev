"""A session factory for tests that build a router but must not reach a database.

Not a test module (no `test_` prefix), so pytest does not collect it.
"""

from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker


class _NoDatabase(async_sessionmaker[AsyncSession]):
    """A session factory that fails when used, as the `None` it stands in for
    did: a route that reaches the database fails on it, which the transport
    answers as a 500."""

    def __init__(self) -> None:
        pass

    def __call__(self, **local_kw: object) -> AsyncSession:
        raise TypeError("there is no database in this test")


NO_DATABASE = _NoDatabase()
