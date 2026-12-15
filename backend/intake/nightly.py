"""Intake's nightly step (spec D4), behind `POST /api/intake/jobs/nightly`.

First it expires sittings nobody has touched for `EXPIRE_AFTER` (thirty
days): the sitting, its photos and its entries go together. "Touched" is
the newest `updated_at` of the sitting or anything in it, so a photo read
or an entry checked last week keeps a month-old sitting. A photo claimed
`reading` more than `STALE_READING` (ten minutes) ago goes back to
`uploaded`: its reader crashed.

Then it matches again the entries a busy source left `reading`
(`retry_reading`, no model call), and reads waiting shelf photos, oldest
first across sittings, one `read_next` at a time, while the free tier
has calls left above the reserve (`intake.budget`). The budget is read
afresh before every photo, because the recorder counts each call in its
own session. A failed read stops the night (the next photo would most
likely fail the same way, and a failed photo waits for Retry); a missing
model key fails it without a call. After `DEADLINE_SECONDS` (480) no new photo is
started: the run ends `waiting`, inside the workflow's ten minutes.

The run's summary is stored as `intake_settings["nightly.last_run"]`
whatever happened, and is what the Jobs page's Intake row reads.
"""

from __future__ import annotations

import logging
import time
import uuid
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import delete, exists, func, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from config import Config
from db import rowcount, scalar_count
from intake.budget import budget_state
from intake.reader import read_next, retry_reading
from intake.seed_import import summary_key
from llm import LLMError, LLMProvider
from models import (
    IntakeArea,
    IntakeEntry,
    IntakePhoto,
    IntakePhotoState,
    IntakeSetting,
    IntakeSitting,
)

logger = logging.getLogger(__name__)

EXPIRE_AFTER = timedelta(days=30)
STALE_READING = timedelta(minutes=10)
# The workflow step gives the call 600s (`curl -m 600`); no new photo is
# started after this many, so one read in flight still ends inside it.
DEADLINE_SECONDS = 480.0
DEADLINE_NOTE = "Stopped at the run's deadline; the rest is read tomorrow"
LAST_RUN_KEY = "nightly.last_run"
NO_MODEL = "No model is configured"


async def expire_sittings(session: AsyncSession, now: datetime) -> tuple[int, int]:
    """Delete sittings untouched since `now - EXPIRE_AFTER`, with their
    photos and entries (FK cascade). Returns `(sittings, photos)` removed.
    The caller commits."""
    cutoff = now - EXPIRE_AFTER
    fresh_photo = exists().where(
        IntakePhoto.sitting_id == IntakeSitting.id, IntakePhoto.updated_at >= cutoff
    )
    fresh_entry = exists().where(
        IntakeEntry.sitting_id == IntakeSitting.id, IntakeEntry.updated_at >= cutoff
    )
    ids = list(
        (
            await session.scalars(
                select(IntakeSitting.id).where(
                    IntakeSitting.updated_at < cutoff, ~fresh_photo, ~fresh_entry
                )
            )
        ).all()
    )
    if not ids:
        return 0, 0
    photos = await session.scalar(
        select(func.count())
        .select_from(IntakePhoto)
        .where(IntakePhoto.sitting_id.in_(ids))
    )
    await session.execute(delete(IntakeSitting).where(IntakeSitting.id.in_(ids)))
    # A seed file's counts (`file.<sitting id>`) go with their sitting.
    await session.execute(
        delete(IntakeSetting).where(
            IntakeSetting.key.in_([summary_key(sitting_id) for sitting_id in ids])
        )
    )
    return len(ids), photos or 0


async def reset_stale_reading(session: AsyncSession, now: datetime) -> int:
    """Put photos claimed `reading` longer than `STALE_READING` ago back to
    `uploaded`: a reader that crashed mid-call never strands a photo. A
    claim sets `updated_at`, so that is the claim's age. Returns how many;
    the caller commits."""
    result = await session.execute(
        update(IntakePhoto)
        .where(
            IntakePhoto.state == IntakePhotoState.READING,
            IntakePhoto.updated_at < now - STALE_READING,
        )
        .values(state=IntakePhotoState.UPLOADED, updated_at=func.now())
    )
    return rowcount(result) or 0


def _waiting_photos():
    return (
        select(IntakePhoto)
        .join(IntakeSitting, IntakeSitting.id == IntakePhoto.sitting_id)
        .where(
            IntakePhoto.state == IntakePhotoState.UPLOADED,
            IntakeSitting.area == IntakeArea.SHELF,
        )
    )


async def _next_sitting(session: AsyncSession) -> uuid.UUID | None:
    return await session.scalar(
        _waiting_photos()
        .with_only_columns(IntakePhoto.sitting_id)
        .order_by(IntakePhoto.created_at, IntakePhoto.id)
        .limit(1)
    )


async def _waiting(session: AsyncSession) -> int:
    return scalar_count(
        await session.scalar(
            select(func.count()).select_from(_waiting_photos().subquery())
        )
    )


async def run_nightly(
    session: AsyncSession,
    config: Config,
    provider_factory: Callable[[], LLMProvider] | None,
    registry: dict,
    now: datetime | None = None,
    *,
    deadline: float = DEADLINE_SECONDS,
    clock: Callable[[], float] = time.monotonic,
) -> dict[str, Any]:
    """Expire, then read within the budget; store and return the summary.

    `state` is `ok` (read until nothing waited), `empty` (nothing to read),
    `waiting` (today's budget ran out, or `deadline` seconds by `clock`
    passed, with photos left), `stopped` (a read failed) or `failed` (no
    model). `ok` is false for the last two, which the workflow reports as
    a failed step. Past the deadline no new photo is started, so the run
    ends inside the workflow's `curl -m 600`.
    """
    started = clock()
    now = now or datetime.now(UTC)
    expired, photos_expired = await expire_sittings(session, now)
    reset = await reset_stale_reading(session, now)
    await session.commit()
    if reset:
        logger.info("intake nightly: %d stale reading photos requeued", reset)
    # Entries a busy source left `reading` are matched again first: no
    # model call, so it runs whatever the budget says.
    await retry_reading(session, registry)

    read = 0
    state = "empty"
    note: str | None = None
    provider: LLMProvider | None = None
    while (sitting_id := await _next_sitting(session)) is not None:
        budget = await budget_state(session, config)
        left = budget["remaining"] if budget["enforced"] else 1
        if left <= 0:
            state = "waiting"
            break
        if clock() - started >= deadline:
            state, note = "waiting", DEADLINE_NOTE
            break
        if provider is None:
            try:
                if provider_factory is None:
                    raise LLMError("no provider")
                provider = provider_factory()
            except LLMError as error:
                state, note = "failed", f"{NO_MODEL}: {error}"
                break
        outcome = await read_next(
            session, sitting_id, provider, left, registry=registry
        )
        if outcome.status == "failed":
            state = "stopped"
            note = outcome.photo.error if outcome.photo else None
            break
        if outcome.status in ("read", "empty"):
            read += 1
            state = "ok"
        else:  # waiting or idle: the queue moved under us; try again tomorrow
            break

    summary = {
        "at": now.isoformat(),
        "state": state,
        "ok": state not in ("failed", "stopped"),
        "expired": expired,
        "photos_expired": photos_expired,
        "read": read,
        "waiting": await _waiting(session),
        "note": note,
    }
    await session.execute(
        insert(IntakeSetting)
        .values(key=LAST_RUN_KEY, value=summary)
        .on_conflict_do_update(
            index_elements=[IntakeSetting.key],
            set_={"value": summary, "updated_at": func.now()},
        )
    )
    await session.commit()
    logger.info(
        "intake nightly: %s, %d expired, %d read, %d waiting",
        state,
        expired,
        read,
        summary["waiting"],
    )
    return summary
