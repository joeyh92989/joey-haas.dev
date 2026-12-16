"""The tag queue: the queue queries, `tag_batch` (one model call), `run_tagging` (the
batches of one run) and the run-status write. No route.
"""

from __future__ import annotations

import logging
import uuid
from collections.abc import Callable
from typing import Any

from sqlalchemy import and_, case, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from closet import tag as closet_tag
from closet.wardrobe.base import GENERIC_FAILURE, TAG_STATUS_KEY
from core.deps import put_setting
from db import rowcount, scalar_count
from llm import Image, LLMError, LLMProvider
from models import (
    ClosetSetting,
    Garment,
    GarmentCategory,
    GarmentColorSource,
    GarmentImage,
    GarmentStatus,
    GarmentTagSource,
)
from recommendations_routes import _failure_note

logger = logging.getLogger(__name__)


def _queued():
    return (
        select(Garment.id)
        .join(GarmentImage, GarmentImage.garment_id == Garment.id)
        .where(
            Garment.status == GarmentStatus.UNTAGGED,
            Garment.tag_source.is_(None),
            Garment.tag_attempts < closet_tag.MAX_ATTEMPTS,
        )
    )


def _requeued():
    """Model-tagged pieces on an older formality scale (#548)."""
    return (
        select(Garment.id)
        .join(GarmentImage, GarmentImage.garment_id == Garment.id)
        .where(
            Garment.tag_source == GarmentTagSource.MODEL,
            Garment.tag_scale < closet_tag.SCALE_VERSION,
            Garment.status.in_((GarmentStatus.ACTIVE, GarmentStatus.PACKED)),
            Garment.tag_attempts < closet_tag.MAX_ATTEMPTS,
        )
    )


def _blank():
    """A field a fill can still give: warmth, formality, or a top's graphic."""
    return or_(
        Garment.warmth.is_(None),
        Garment.formality.is_(None),
        and_(Garment.category == GarmentCategory.TOP, Garment.graphic.is_(None)),
    )


def _to_fill():
    """Hand-saved pieces still missing warmth or formality (#549), or a
    top whose graphic flag is not known (#550)."""
    return (
        select(Garment.id)
        .join(GarmentImage, GarmentImage.garment_id == Garment.id)
        .where(
            Garment.tag_source == GarmentTagSource.MANUAL,
            _blank(),
            Garment.status.in_((GarmentStatus.ACTIVE, GarmentStatus.PACKED)),
            Garment.tag_attempts < closet_tag.MAX_ATTEMPTS,
        )
    )


def _queue_for(mode: str):
    return {"new": _queued, "fill": _to_fill, "retag": _requeued}[mode]()


async def _count(session: AsyncSession, queue) -> int:
    count = await session.scalar(select(func.count()).select_from(queue.subquery()))
    return scalar_count(count)


async def count_new(session: AsyncSession) -> int:
    return await _count(session, _queued())


async def count_retag(session: AsyncSession) -> int:
    return await _count(session, _requeued())


async def count_fill(session: AsyncSession) -> int:
    return await _count(session, _to_fill())


async def _strike(
    session: AsyncSession, ids: list[uuid.UUID], mode: closet_tag.Mode = "new"
) -> None:
    if mode not in closet_tag.MODES:
        raise ValueError(f"unknown tag mode {mode!r}")
    owner = {
        "new": Garment.tag_source.is_(None),
        "fill": Garment.tag_source == GarmentTagSource.MANUAL,
        "retag": Garment.tag_source == GarmentTagSource.MODEL,
    }[mode]
    await session.execute(
        update(Garment)
        .where(Garment.id.in_(ids), owner)
        # `updated_at` is the photo's cache version: the column's onupdate
        # would move it, so it is set to itself.
        .values(tag_attempts=Garment.tag_attempts + 1, updated_at=Garment.updated_at)
    )
    await session.commit()


async def tag_batch(
    session: AsyncSession,
    provider_factory: Callable[[], LLMProvider] | None,
    only: list[uuid.UUID] | None = None,
    mode: closet_tag.Mode = "new",
    sent: set[uuid.UUID] | None = None,
) -> dict[str, Any]:
    """One model call over the oldest queued garments (or over `only`,
    the ones still queued), or none when there is nothing to tag. Never
    raises: the answer says what happened. `mode` picks the queue:
    `"new"` (first-time, `_queued`), `"fill"` (warmth, formality and, on
    a top, graphic blanks on hand-saved pieces, `_to_fill`) or `"retag"`
    (formality and, on a top, graphic, `_requeued`). The graphic flag is
    written for tops only. A top whose graphic comes back unusable stays
    queued: a first-time tag leaves `tag_scale` one below current, and a
    re-tag keeps `tag_scale` and strikes it (gone after MAX_ATTEMPTS).
    `sent` is the run's set of ids already asked: fill and re-tag batches
    leave them out, so a piece still blank after its call is not asked
    again tonight (one strike a night at most), and every id this call
    sends is added to it. `only` ignores it: a rejected
    batch's single retry is allowed once. `"new"` is left as it was.

    `called` is whether a model call was spent, `stop` whether the run
    should go no further (no model, or a model error), and `retry` the
    ids of a rejected batch of more than one, to be tried one at a time.

    **Strikes apply only to a single-photo call.** When a batch of
    several is rejected (an answer that does not match the photos, an
    unreadable one, or the model's unexplained error) nobody knows which
    photo is at fault, so none is struck: the ids come back in `retry`
    and the run (`run_tagging`) sends each alone, one call apiece against the
    same budget. A single photo that fails the same way takes a strike.
    A quota or overload error never strikes, since it says nothing about
    the photos."""
    if mode not in closet_tag.MODES:
        raise ValueError(f"unknown tag mode {mode!r}")
    query = (
        select(Garment.id, GarmentImage.webp)
        .join(GarmentImage, GarmentImage.garment_id == Garment.id)
        .where(Garment.id.in_(_queue_for(mode)))
    )
    if only is not None:
        query = query.where(Garment.id.in_(only))
    elif sent and mode != "new":
        query = query.where(Garment.id.not_in(sent))
    rows = (
        await session.execute(
            query.order_by(Garment.created_at, Garment.id).limit(closet_tag.BATCH_SIZE)
        )
    ).all()
    # Done reading: no connection is held through the model call.
    await session.commit()
    idle = {"tagged": 0, "called": False, "stop": False, "note": None, "retry": []}
    if not rows:
        return idle
    if provider_factory is None:
        return {**idle, "stop": True, "note": "No model is configured"}
    # Built before any call, apart from the call's own errors: a missing
    # key is the service's configuration, never the photos' fault.
    try:
        provider = provider_factory()
    except LLMError as error:
        logger.warning("closet tag has no model: %s", error)
        return {**idle, "stop": True, "note": f"No model is configured: {error}"}

    ids = [row.id for row in rows]
    if sent is not None:
        sent.update(ids)
    images = [Image("image/webp", row.webp) for row in rows]
    del rows
    single = len(ids) == 1

    async def rejected(note: str, stop: bool = False) -> dict[str, Any]:
        if single:
            await _strike(session, ids, mode)
            return {**idle, "called": True, "stop": stop, "note": note}
        return {
            **idle,
            "called": True,
            "note": f"{note}; trying them one at a time",
            "retry": ids,
        }

    try:
        payload = await provider.complete_json(
            closet_tag.build_prompt(len(ids)),
            closet_tag.TAG_SCHEMA,
            images=images,
        )
        tagged = closet_tag.validate(payload, len(ids), mode=mode)
    except LLMError as error:
        logger.warning("closet tag model call failed: %s", error)
        note = _failure_note(str(error))
        # A quota or overload says nothing about the photos; only the
        # catch-all might be a photo the model refuses.
        if note == GENERIC_FAILURE:
            return await rejected(note, stop=True)
        return {**idle, "called": True, "stop": True, "note": note}
    except closet_tag.TagBatchError as error:
        logger.warning("closet tag answer rejected: %s", error)
        return await rejected(
            "The model’s answer didn’t match the photos; they stay queued"
        )
    except Exception as error:  # an unreadable answer must not stop the run
        logger.exception("closet tag model call failed unexpectedly")
        return await rejected(
            f"The model’s answer couldn’t be read ({type(error).__name__})"
        )

    written = 0
    if mode == "fill":
        blank_before = {
            row.id: row
            for row in await session.execute(
                select(
                    Garment.id,
                    Garment.category,
                    Garment.warmth,
                    Garment.formality,
                    Garment.graphic,
                ).where(Garment.id.in_(ids))
            )
        }
        unusable: list[uuid.UUID] = []
        for garment_id, entry in zip(ids, tagged, strict=True):
            # Only the blanks, and a field set by hand during the call
            # wins (COALESCE in SQL). `tag_source`, colours and the
            # photo's cache version `updated_at` never move. The scale is
            # current only when this fill wrote the formality.
            values: dict[str, Any] = {}
            warmth = entry.attributes["warmth"]
            formality = entry.attributes["formality"]
            was = blank_before.get(garment_id)
            # Only a top carries the flag.
            graphic = (
                entry.attributes["graphic"]
                if was is not None and was.category == GarmentCategory.TOP
                else None
            )
            progress = was is not None and (
                (was.warmth is None and warmth is not None)
                or (was.formality is None and formality is not None)
                or (
                    was.category == GarmentCategory.TOP
                    and was.graphic is None
                    and graphic is not None
                )
            )
            if not progress:
                unusable.append(garment_id)
            if warmth is not None:
                values["warmth"] = func.coalesce(Garment.warmth, warmth)
            if formality is not None:
                values["formality"] = func.coalesce(Garment.formality, formality)
                values["tag_scale"] = case(
                    (Garment.formality.is_(None), closet_tag.SCALE_VERSION),
                    else_=Garment.tag_scale,
                )
            if graphic is not None:
                values["graphic"] = func.coalesce(Garment.graphic, graphic)
            if values:
                result = await session.execute(
                    update(Garment)
                    .where(
                        Garment.id == garment_id,
                        Garment.tag_source == GarmentTagSource.MANUAL,
                        Garment.status.in_(
                            (GarmentStatus.ACTIVE, GarmentStatus.PACKED)
                        ),
                        _blank(),
                    )
                    .values(**values, updated_at=Garment.updated_at)
                    .returning(
                        Garment.category,
                        Garment.warmth,
                        Garment.formality,
                        Garment.graphic,
                    )
                )
                # Filled means no longer blank, not merely written to.
                after = result.first()
                written += int(
                    after is not None
                    and None not in (after.warmth, after.formality)
                    and not (
                        after.category == GarmentCategory.TOP and after.graphic is None
                    )
                )
        # A piece the call gave nothing usable for takes a strike. One
        # that gained a field is not struck: it is asked again for the
        # rest. This still ends: once it is blank on one field only, a
        # call that leaves that field unusable gains nothing, so it is
        # struck on every later night and leaves after MAX_ATTEMPTS.
        if unusable:
            await session.execute(
                update(Garment)
                .where(
                    Garment.id.in_(unusable),
                    Garment.tag_source == GarmentTagSource.MANUAL,
                    _blank(),
                )
                .values(
                    tag_attempts=Garment.tag_attempts + 1,
                    updated_at=Garment.updated_at,
                )
            )
        await session.commit()
        return {**idle, "tagged": written, "called": True}
    if mode == "retag":
        categories = dict(
            (
                await session.execute(
                    select(Garment.id, Garment.category).where(Garment.id.in_(ids))
                )
            ).all()
        )
        for garment_id, entry in zip(ids, tagged, strict=True):
            # Formality, the graphic flag (tops only) and the scale they
            # were read on, nothing else. An unusable formality keeps the
            # old one but still marks the piece done, or it would be asked
            # for every night. A top whose graphic is unusable is not
            # done: it keeps its scale and takes a strike, so it is asked
            # again on a later night and leaves after MAX_ATTEMPTS. No
            # `updated_at` is the photo's cache version: the column's
            # onupdate would move it, so it is set to itself.
            is_top = categories.get(garment_id) == GarmentCategory.TOP
            graphic = entry.attributes["graphic"]
            values: dict[str, Any] = {}
            if entry.attributes["formality"] is not None:
                values["formality"] = entry.attributes["formality"]
            if is_top and isinstance(graphic, bool):
                values["graphic"] = graphic
            if is_top and not isinstance(graphic, bool):
                values["tag_attempts"] = Garment.tag_attempts + 1
            else:
                values["tag_scale"] = closet_tag.SCALE_VERSION
            result = await session.execute(
                update(Garment)
                .where(
                    Garment.id == garment_id,
                    Garment.tag_source == GarmentTagSource.MODEL,
                    Garment.tag_scale < closet_tag.SCALE_VERSION,
                )
                .values(**values, updated_at=Garment.updated_at)
            )
            written += rowcount(result) or 0
        await session.commit()
        return {**idle, "tagged": written, "called": True}
    for garment_id, entry in zip(ids, tagged, strict=True):
        values = dict(entry.attributes)
        values["category"] = GarmentCategory(values["category"])
        # A colour from a store or a hand edit is kept, and so is a
        # brand already set; decided in SQL so a save that lands during
        # the model call is respected too.
        fixed = Garment.color_source.in_(
            (GarmentColorSource.VENDOR, GarmentColorSource.MANUAL)
        )
        for field in closet_tag.COLOUR_FIELDS:
            values[field] = case((fixed, getattr(Garment, field)), else_=values[field])
        values["brand"] = case(
            (fixed & Garment.brand.is_not(None), Garment.brand),
            else_=values["brand"],
        )
        # A store's own title is kept too (vendor only; manual keeps
        # just the colour).
        values["name"] = case(
            (
                (Garment.color_source == GarmentColorSource.VENDOR)
                & Garment.name.is_not(None)
                & (Garment.name != ""),
                Garment.name,
            ),
            else_=values["name"],
        )
        result = await session.execute(
            update(Garment)
            .where(
                Garment.id == garment_id,
                Garment.tag_source.is_(None),
                Garment.status == GarmentStatus.UNTAGGED,
            )
            .values(
                **values,
                color_source=case(
                    (Garment.color_source.is_(None), GarmentColorSource.MODEL),
                    else_=Garment.color_source,
                ),
                tag_source=GarmentTagSource.MODEL,
                # A top the model gave no usable graphic for is asked
                # again by the re-tag.
                tag_scale=(
                    closet_tag.SCALE_VERSION
                    if values["category"] != GarmentCategory.TOP
                    or values["graphic"] is not None
                    else closet_tag.SCALE_VERSION - 1
                ),
                status=GarmentStatus.ACTIVE,
                updated_at=func.now(),
            )
        )
        written += rowcount(result) or 0
    await session.commit()
    return {**idle, "tagged": written, "called": True}


async def run_tagging(
    session: AsyncSession,
    provider_factory: Callable[[], LLMProvider] | None,
    budget: int,
    batches: int | None = None,
    allow_retag: bool = True,
) -> dict[str, Any]:
    """Batches until `budget` calls are spent, a model error stops it,
    the queues are empty, or `batches` queue batches have been taken.
    The queues go in order: first-time, then fill (#549), then re-tag;
    a batch is all one mode. A rejected batch's singles are tried before
    the next batch, each one a call against the same budget. `allow_retag`
    False (Tag now) keeps to the first-time queue. `state` is the job's
    word for it."""
    done = {"new": 0, "fill": 0, "retag": 0}
    calls = taken = 0
    retrying = "new"  # the mode `pending` holds
    note = None
    state = "off" if budget == 0 else "ok"
    pending: list[uuid.UUID] = []
    sent: set[uuid.UUID] = set()  # ids asked this run (fill, re-tag skip them)
    while calls < budget:
        mode = "new"
        if pending:
            mode = retrying
            result = await tag_batch(
                session, provider_factory, only=[pending.pop(0)], mode=mode, sent=sent
            )
        elif batches is not None and taken >= batches:
            break
        else:
            result = await tag_batch(session, provider_factory, sent=sent)
            taken += 1
            for later in ("fill", "retag") if allow_retag else ():
                if result["called"] or result["stop"] or result["retry"]:
                    break
                # Nothing in the earlier queues: the next one takes the call.
                mode = later
                result = await tag_batch(
                    session, provider_factory, mode=mode, sent=sent
                )
        done[mode] += result["tagged"]
        calls += int(result["called"])
        note = result["note"] or note
        if result["retry"]:
            retrying = mode
        pending.extend(result["retry"])
        if result["stop"]:
            # No model at all is a failed night; a quota or overload
            # after a call is a run cut short, worded by its note.
            state = "stopped" if result["called"] else "failed"
            break
        if not result["called"] and not pending:
            break
    if state == "ok" and calls == 0:
        state = "empty"
    return {
        "state": state,
        "tagged": done["new"],
        "filled": done["fill"],
        "retagged": done["retag"],
        "calls": calls,
        "note": note,
    }


async def write_tag_status(session: AsyncSession, summary: dict[str, Any]) -> None:
    await put_setting(session, ClosetSetting, TAG_STATUS_KEY, summary)
    await session.commit()
