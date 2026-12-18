"""The stored plan's facts and its read: which pieces are inactive, in the wash or
turned down, `WeekFacts`, `read_row` and the Today `answer`.
"""

from __future__ import annotations

import contextlib
import copy
import uuid
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import date
from typing import Any

from sqlalchemy import exists, select
from sqlalchemy.ext.asyncio import AsyncSession

from closet import snapshot as closet_snapshot
from closet.today.base import queue_fields
from closet.today.reading import effective, feedback_in_force, load_override, worn_today
from closet.wardrobe.base import OCCASIONS
from closet.wardrobe.garment_out import (
    _image_url,
    cutout_luma_of,
    image_states,
    photo_state,
)
from closet.wardrobe.profile_rules import load_profile, profile_out
from closet.wardrobe.wash import derived_dirty
from models import (
    Garment,
    GarmentFeedback,
    GarmentFeedbackKind,
    GarmentImage,
    GarmentStatus,
    OutfitPlan,
    OutfitPlanState,
)


async def active_ids(session: AsyncSession, ids: set[uuid.UUID]) -> set[uuid.UUID]:
    """The subset of `ids` that are active garments."""
    if not ids:
        return set()
    return set(
        (
            await session.scalars(
                select(Garment.id).where(
                    Garment.id.in_(ids), Garment.status == GarmentStatus.ACTIVE
                )
            )
        ).all()
    )


async def names_inactive(
    session: AsyncSession,
    plan: dict[str, Any],
    snapshot: closet_snapshot.ClosetSnapshot | None = None,
) -> bool:
    """True when the plan names a garment that is deleted or not active.

    A body that cannot be read (null alternatives, a non-UUID id) counts as
    stale, so it is planned again instead of locking Today out."""
    try:
        outfits = [plan.get("lead"), *(plan.get("alternatives") or [])]
        named = {
            uuid.UUID(g["id"])
            for outfit in outfits
            if outfit
            for g in outfit["garments"]
            if not g.get("transient")
        }
    except (KeyError, TypeError, ValueError, AttributeError):
        return True
    if not named:
        return False
    active = (
        await active_ids(session, named)
        if snapshot is None
        else snapshot.active_ids(named)
    )
    return active != named


async def names_in_hamper(
    session: AsyncSession, plan: dict[str, Any], lead_only: bool = False
) -> bool:
    """True when the plan names a piece now in the wash, other than its
    own lock (the owner's choice). `lead_only` is for a pinned row, where
    only the outfit the owner chose counts. A body that cannot be read is
    left to `names_inactive`, which calls it stale first."""
    try:
        outfits = [plan.get("lead")]
        if not lead_only:
            outfits += plan.get("alternatives") or []
        named = {
            uuid.UUID(g["id"])
            for outfit in outfits
            if outfit
            for g in outfit["garments"]
            if not g.get("transient")
        }
    except (KeyError, TypeError, ValueError, AttributeError):
        return False
    with contextlib.suppress(ValueError):  # no lock
        named.discard(uuid.UUID(str(plan.get("lock"))))
    if not named:
        return False
    rows = (await session.scalars(select(Garment).where(Garment.id.in_(named)))).all()
    if any(row.in_hamper_since is not None for row in rows):
        return True
    return bool(await derived_dirty(session, rows))


async def names_turned_down(
    session: AsyncSession,
    plan: dict[str, Any],
    day: date,
    occasion: str,
) -> bool:
    """True when the stored plan names a piece turned down since (#551)
    for this day and occasion, other than the plan's own lock. Feedback
    rewrites no plan itself: the next read finds it stale here."""
    turned = {
        str(row.garment_id)
        for row, _ in await feedback_in_force(session, day, occasion)
    }
    turned.discard(str(plan.get("lock")))
    if not turned:
        return False
    outfits = [plan.get("lead"), *(plan.get("alternatives") or [])]
    return any(
        g["id"] in turned
        for outfit in outfits
        if outfit
        for g in outfit["garments"]
        if not g.get("transient")
    )


async def kept_lock(session: AsyncSession, plan: dict[str, Any]) -> str | None:
    """The stale plan's Build-around lock, when that garment is still active."""
    try:
        lock = uuid.UUID(str(plan.get("lock")))
    except ValueError:
        return None
    return str(lock) if lock in await active_ids(session, {lock}) else None


@dataclass
class WeekFacts:
    """What `read_row` needs from the database for a run of rows, read once
    (#937): the garments the rows name, which of them read as in the
    hamper, and the piece feedback that could apply to the days."""

    garments: dict[uuid.UUID, Garment]
    dirty: set[uuid.UUID]
    feedback: list[GarmentFeedback]


def _named_ids(
    plan: dict[str, Any], *, lead_only: bool = False
) -> set[uuid.UUID] | None:
    """The non-transient garment ids a stored body names (its lead only,
    or with its alternatives); None when the body cannot be read."""
    try:
        outfits = [plan.get("lead")]
        if not lead_only:
            outfits += plan.get("alternatives") or []
        return {
            uuid.UUID(g["id"])
            for outfit in outfits
            if outfit
            for g in outfit["garments"]
            if not g.get("transient")
        }
    except (KeyError, TypeError, ValueError, AttributeError):
        return None


async def week_facts(
    session: AsyncSession, rows: list[OutfitPlan | None], first: date, last: date
) -> WeekFacts:
    """The garments, hamper state and feedback for `rows` in constant
    queries: one garments select, `derived_dirty` once (a profile read and
    one grouped wears query), one feedback select."""
    named: set[uuid.UUID] = set()
    for row in rows:
        if row is not None and row.state != OutfitPlanState.WORN:
            named |= _named_ids(row.body) or set()
    garments = (
        {
            g.id: g
            for g in await session.scalars(select(Garment).where(Garment.id.in_(named)))
        }
        if named
        else {}
    )
    feedback = list(
        await session.scalars(
            select(GarmentFeedback).where(
                GarmentFeedback.day.between(first, last)
                | (GarmentFeedback.kind == GarmentFeedbackKind.NEVER_FOR_OCCASION)
            )
        )
    )
    return WeekFacts(
        garments, await derived_dirty(session, garments.values()), feedback
    )


def facts_from(
    snapshot: closet_snapshot.ClosetSnapshot, rows: list[OutfitPlan | None]
) -> WeekFacts:
    """`week_facts` answered from a snapshot, without a query. The
    snapshot's feedback is active garments only; a named garment that is
    not active reads as inactive before feedback is looked at, so
    `read_row` answers the same."""
    named: set[uuid.UUID] = set()
    for row in rows:
        if row is not None and not snapshot.first <= row.day <= snapshot.last:
            raise ValueError(f"no feedback was loaded for {row.day}")
        if row is not None and row.state != OutfitPlanState.WORN:
            named |= _named_ids(row.body) or set()
    garments = {i: snapshot.garments[i] for i in named if i in snapshot.garments}
    return WeekFacts(
        garments,
        snapshot.dirty_ids() & garments.keys(),
        [row for row, _ in snapshot.feedback],
    )


def _facts_inactive(facts: WeekFacts, plan: dict[str, Any]) -> bool:
    named = _named_ids(plan, lead_only=False)
    if named is None:
        return True
    return any(
        (g := facts.garments.get(i)) is None or g.status != GarmentStatus.ACTIVE
        for i in named
    )


def _facts_in_hamper(facts: WeekFacts, plan: dict[str, Any], lead_only: bool) -> bool:
    named = _named_ids(plan, lead_only=lead_only)
    if not named:
        return False
    with contextlib.suppress(ValueError):  # no lock
        named.discard(uuid.UUID(str(plan.get("lock"))))
    return any(
        i in facts.dirty
        or ((g := facts.garments.get(i)) is not None and g.in_hamper_since is not None)
        for i in named
    )


def _facts_turned_down(
    facts: WeekFacts, plan: dict[str, Any], day: date, occasion: str
) -> bool:
    turned = {
        str(f.garment_id)
        for f in facts.feedback
        if f.day == day
        or (f.kind == GarmentFeedbackKind.NEVER_FOR_OCCASION and f.occasion == occasion)
    }
    turned.discard(str(plan.get("lock")))
    if not turned:
        return False
    outfits = [plan.get("lead"), *(plan.get("alternatives") or [])]
    return any(
        g["id"] in turned
        for outfit in outfits
        if outfit
        for g in outfit["garments"]
        if not g.get("transient")
    )


async def read_row(
    session: AsyncSession,
    row: OutfitPlan | None,
    day: date,
    occasion: str,
    facts: WeekFacts | None = None,
) -> dict[str, Any]:
    """What a stored row says about itself, read and never fixed: its
    state, queue fields (`queue_fields`), notes, and `stale`
    (`inactive`, `laundry` or `turned_down`, the tests `GET /today` plans
    again on). A worn row is the day's record, so it is never stale, and a
    pinned one is stale only when it names an inactive piece or its lead
    names one in the wash (`GET /today` unpins it then). Writes nothing.
    `facts` (`week_facts`) answers the three tests from memory instead of
    asking the database per row."""
    body: dict[str, Any] = dict(row.body) if row is not None else {}
    stale = None
    if row is not None and row.state != OutfitPlanState.WORN:
        pinned = row.state == OutfitPlanState.PINNED
        if facts is None:
            inactive = await names_inactive(session, body)
            hamper = not inactive and await names_in_hamper(
                session, body, lead_only=pinned
            )
            turned = (
                not inactive
                and not hamper
                and not pinned
                and await names_turned_down(session, body, day, occasion)
            )
        else:
            inactive = _facts_inactive(facts, body)
            hamper = not inactive and _facts_in_hamper(facts, body, pinned)
            turned = (
                not inactive
                and not hamper
                and not pinned
                and _facts_turned_down(facts, body, day, occasion)
            )
        # pinned: Week keeps it pinned and says so; /today unpins it. A
        # pinned row is the owner's choice, so /today serves it as is.
        if inactive:
            stale = "inactive"
        elif hamper:
            stale = "laundry"
        elif turned:
            stale = "turned_down"
    return {
        "state": row.state.value if row is not None else None,
        **queue_fields(row),
        # Strikes so far, for "(1 of 3 tries)"; only a projected row has any.
        "queue_attempts": (
            row.queue_attempts
            if row is not None and row.state == OutfitPlanState.PROJECTED
            else None
        ),
        "notes": list((body or {}).get("notes") or []),
        "stale": stale,
    }


async def worn_tiles_for(
    session: AsyncSession, rows: list[OutfitPlan | None]
) -> list[list[dict[str, Any]] | None]:
    """Each worn row's `worn_garments` as tiles (the plan's tile shape),
    in order and de-duplicated, every garment and photo resolved in one
    select each across all the rows; an id with no garment (deleted) has no
    tile. None for a row that is not worn."""
    wanted: list[list[uuid.UUID] | None] = []
    for row in rows:
        if row is None or row.state != OutfitPlanState.WORN:
            wanted.append(None)
            continue
        ids: list[uuid.UUID] = []
        for g in (row.body or {}).get("worn_garments") or []:
            try:
                one = uuid.UUID(str(g))
            except ValueError:
                continue
            if one not in ids:
                ids.append(one)
        wanted.append(ids)
    every = {i for ids in wanted if ids for i in ids}
    garments: dict[uuid.UUID, Garment] = {}
    with_photo: Mapping[uuid.UUID, str] = {}
    if every:
        garments = {
            g.id: g
            for g in await session.scalars(select(Garment).where(Garment.id.in_(every)))
        }
        with_photo = await image_states(session, list(every))

    def tile(g: Garment) -> dict[str, Any]:
        slot = g.category.value if g.category is not None else None
        return {
            "slot": slot,
            "id": str(g.id),
            "name": g.name or (f"unnamed {slot}" if slot else "unnamed piece"),
            "primary_color": g.primary_color,
            "color_name": g.color_name,
            "primary_hex": g.primary_hex,
            "secondary_hex": g.secondary_hex,
            "image": _image_url(g, g.id in with_photo, with_photo.get(g.id, "none")),
            "cutout_luma": cutout_luma_of(with_photo.get(g.id)),
            "qualifier": None,
            "transient": False,
        }

    return [
        None if ids is None else [tile(garments[i]) for i in ids if i in garments]
        for ids in wanted
    ]


async def restamp_images(
    session: AsyncSession, plans: list[dict[str, Any] | None]
) -> list[dict[str, Any] | None]:
    """The stored plans with every tile's `image` rebuilt from the garment's
    CURRENT photo and cutout state (#852). A plan stores the URL it was made
    with, and a `variant=cutout` URL 404s once the cutout is switched off or
    the photo replaced; a cutout made later is picked up too. One statement
    for all the plans; the stored body is never changed, and a tile whose
    garment is gone (or a transient one) keeps what it has."""

    def tiles(plan: dict[str, Any] | None):
        outfits = [] if plan is None else [plan.get("lead")]
        if plan is not None:
            outfits += plan.get("alternatives") or []
        return [
            g
            for outfit in outfits
            if outfit
            for g in outfit.get("garments") or []
            if isinstance(g, dict) and not g.get("transient") and g.get("image")
        ]

    ids: set[uuid.UUID] = set()
    for plan in plans:
        for g in tiles(plan):
            with contextlib.suppress(ValueError, TypeError, AttributeError):
                ids.add(uuid.UUID(str(g["id"])))
    if not ids:
        return plans
    # One statement: the garment, whether it has a photo, its cutout state.
    state = (
        select(GarmentImage.cutout_state)
        .where(GarmentImage.garment_id == Garment.id)
        .scalar_subquery()
    )
    luma = (
        select(GarmentImage.cutout_luma)
        .where(GarmentImage.garment_id == Garment.id)
        .scalar_subquery()
    )
    has_photo = exists().where(GarmentImage.garment_id == Garment.id)
    rows: dict[uuid.UUID, Garment] = {}
    states: dict[uuid.UUID, str] = {}
    for garment, photo, cutout, measured in await session.execute(
        select(Garment, has_photo, state, luma).where(Garment.id.in_(ids))
    ):
        rows[garment.id] = garment
        if photo:
            states[garment.id] = photo_state(cutout, measured)
    out: list[dict[str, Any] | None] = []
    for plan in plans:
        if plan is None:
            out.append(None)
            continue
        fresh = copy.deepcopy(plan)
        for g in tiles(fresh):
            try:
                gid = uuid.UUID(str(g["id"]))
            except (ValueError, TypeError):
                continue
            if gid not in rows:
                continue
            current = _image_url(rows[gid], gid in states, states.get(gid, "none"))
            # Only a change of rendition (or a photo gone) rewrites the URL;
            # a tile that already points at the right one stays as stored.
            if ("variant=cutout" in (current or "")) != (
                "variant=cutout" in g["image"]
            ):
                g["image"] = current
            # The luma follows the cutout that is on now, not the stored one.
            g["cutout_luma"] = cutout_luma_of(states.get(gid))
        out.append(fresh)
    return out


async def answer(
    session: AsyncSession,
    day: date,
    plan: dict | None,
    just_now: bool,
    queued: bool = True,
) -> dict[str, Any]:
    """`queued` False (Match this: a plan that is stored nowhere) leaves
    the queue fields empty; so does a plan with no stored row."""
    profile = profile_out(await load_profile(session))
    occasion, bike = effective(profile, await load_override(session, day), day)
    row = (
        await session.get(OutfitPlan, (day, plan["occasion"], plan["bike"]))
        if plan is not None and queued
        else None
    )
    plan = (await restamp_images(session, [plan]))[0]
    return {
        **queue_fields(row),
        "plan": plan,
        "planned_just_now": just_now,
        "worn": await worn_today(session, day),
        "defaults": {"occasion": occasion, "bike": bike},
        "occasions": list(OCCASIONS),
    }
