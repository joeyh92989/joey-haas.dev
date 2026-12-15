"""Database engine and session management."""

from __future__ import annotations

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Any, cast
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from sqlalchemy.engine import CursorResult, Result
from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)

ASYNC_SCHEME = "postgresql+asyncpg"

# libpq query parameters that asyncpg's connect() does not accept. Neon hands
# out URLs carrying sslmode and channel_binding; passed through unmodified they
# raise TypeError deep inside the driver, a long way from the cause.
LIBPQ_ONLY_PARAMS = frozenset(
    {"sslmode", "channel_binding", "options", "target_session_attrs"}
)

# Neon requires TLS. asyncpg spells that `ssl`, not `sslmode`.
CONNECT_ARGS = {"ssl": "require"}

LOCAL_HOSTS = ("localhost", "127.0.0.1")


def connect_args_for(url: str) -> dict:
    """TLS settings for `url`.

    Hosted Postgres requires TLS; a local one has none configured and
    refuses the connection outright. Deciding here rather than at each call
    site means the CI service container and Neon both work unchanged.
    """
    return {} if urlsplit(url).hostname in LOCAL_HOSTS else dict(CONNECT_ARGS)


def normalize_async_url(url: str) -> str:
    """Rewrites a libpq-style Postgres URL into one asyncpg accepts.

    Neon's console gives out `postgresql://...?sslmode=require&channel_binding=require`.
    Two things are wrong with that for our purposes: the bare `postgresql`
    scheme selects a synchronous driver, which create_async_engine refuses, and
    the query parameters are libpq's rather than asyncpg's.

    Normalizing here rather than asking a human to hand-edit the URL means
    pasting the string straight from the Neon console is always correct.
    """
    parts = urlsplit(url)
    kept = [(k, v) for k, v in parse_qsl(parts.query) if k not in LIBPQ_ONLY_PARAMS]
    return urlunsplit(
        (ASYNC_SCHEME, parts.netloc, parts.path, urlencode(kept), parts.fragment)
    )


def create_engine_and_sessionmaker(
    url: str,
) -> tuple[AsyncEngine, async_sessionmaker[AsyncSession]]:
    """Builds an async engine and session factory for `url`.

    Prepared statements are deliberately left enabled. The well-known
    DuplicatePreparedStatementError with asyncpg behind PgBouncer does not apply
    to Neon, which configures max_prepared_statements=1000, and disabling the
    statement cache measurably degrades performance.

    pool_pre_ping is on because Neon's compute scales to zero after five minutes
    idle; without it the first request after a sleep fails on a connection the
    pool still believes is alive.
    """
    normalized = normalize_async_url(url)
    engine = create_async_engine(
        normalized,
        pool_pre_ping=True,
        connect_args=connect_args_for(normalized),
        future=True,
    )
    factory = async_sessionmaker(engine, expire_on_commit=False)
    return engine, factory


def rowcount(result: Result[Any]) -> int:
    """Rows a DML statement matched, as an int.

    `session.execute` is typed to return `Result`, which has no `rowcount`;
    an INSERT, UPDATE or DELETE actually returns a `CursorResult`. The value
    is the driver's, so it can be -1 when the driver does not report one.
    """
    return cast("CursorResult[Any]", result).rowcount


def scalar_count(value: int | None) -> int:
    """A `count(...)` scalar as an int.

    `session.scalar` is typed `Optional`, but a count aggregate never returns
    NULL; this only gives the value its int type.
    """
    return value or 0


async def release_transaction(session: AsyncSession) -> None:
    """Ends the read transaction before a slow external call (HTTP, model).

    Neon pins a backend connection for as long as a transaction is open and
    enforces idle-in-transaction limits, so a route must not hold one across
    a 10 to 150 second wait. Call it with nothing pending (it raises RuntimeError
    otherwise): it commits, so the loaded rows stay readable
    (`expire_on_commit=False`). The route's own
    write after the call opens a fresh transaction and so must read or lock
    what it depends on again; a value read before the call may be stale.
    """
    if session.new or session.dirty or session.deleted:
        raise RuntimeError(
            "release_transaction would commit pending changes; "
            "write after the slow call, not before it"
        )
    await session.commit()


def engine_lifespan(engine: AsyncEngine):
    """A FastAPI lifespan that disposes `engine` on shutdown.

    Without it the pool's connections outlive the process and sit open until the
    server times them out. Neon's free plan has a connection ceiling, and Render
    restarts this service on every deploy and every wake from idle, so abandoned
    connections accumulate at exactly the moments the app is least able to
    afford them.
    """

    @asynccontextmanager
    async def lifespan(_app) -> AsyncIterator[None]:
        yield
        await engine.dispose()

    return lifespan
