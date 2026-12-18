"""Today's reads of the closet and its plan body: pieces, worn history, feedback, the
day's override, tiles and the stored plan row, plus the shortlist images. Reads
only; the plan writers are in `plan.py` and the week engine.
"""

from __future__ import annotations

import asyncio
import logging
import uuid
from datetime import date, timedelta
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from closet import domain as closet
from closet import rank as closet_rank
from closet import snapshot as closet_snapshot
from closet.images import resize_webp
from closet.today.base import (
    OVERRIDE_DAYS_AHEAD,
    THUMB_EDGE,
    TRANSIENT_ID,
    WEARS_WINDOW_DAYS,
    _unprocessable,
)
from closet.today.deps import TodayDeps
from closet.wardrobe.base import DEFAULT_WEEK, OCCASIONS
from closet.wardrobe.garment_out import _image_url, cutout_luma_of, image_states
from closet.wardrobe.wash import derived_dirty
from llm import Image
from models import (
    ClosetDayOverride,
    Garment,
    GarmentFeedback,
    GarmentFeedbackKind,
    GarmentImage,
    GarmentStatus,
    Outfit,
    OutfitGarment,
    OutfitPlan,
    Wear,
)

logger = logging.getLogger(__name__)


def stored_read(body: dict[str, Any]) -> closet.WeatherRead | None:
    """The weather a stored plan was made on, or None when the body does not
    carry it (a plan from before it did): such a day is not comparable."""
    stored = body.get("weather")
    if not isinstance(stored, dict):
        return None
    low, high = stored.get("low"), stored.get("high")
    if isinstance(low, bool) or not isinstance(low, int):
        return None
    if isinstance(high, bool) or not isinstance(high, int):
        return None
    return closet.WeatherRead(
        low,
        high,
        wet=bool(stored.get("wet")),
        snow=bool(stored.get("snow")),
        forecast=bool(stored.get("forecast")),
    )


def _piece(
    row: Garment, last_worn: date | None, wears_30: int, dirty: bool = False
) -> closet.Piece:
    if row.category is None:
        # The closet query reads tagged garments only; a bare read raised here.
        raise ValueError("garment has no category")
    category = row.category.value
    return closet.Piece(
        id=str(row.id),
        name=row.name or f"unnamed {category}",
        category=category,
        subtype=row.subtype,
        primary_color=row.primary_color,
        color_name=row.color_name,
        primary_hex=row.primary_hex,
        secondary_hex=row.secondary_hex,
        pattern=row.pattern,
        material=row.material,
        warmth=row.warmth,
        formality=row.formality,
        graphic=row.graphic,
        seasons=tuple(row.seasons or ()),
        last_worn=last_worn,
        wears_30=wears_30,
        # The one place a piece is judged in the wash: put there by hand or
        # derived from its wears (#832).
        in_hamper=row.in_hamper_since is not None or dirty,
    )


def _transient(attributes: dict[str, Any]) -> closet.Piece:
    return closet.Piece(
        id=TRANSIENT_ID,
        name=attributes.get("name") or f"{attributes['category']} from the photo",
        category=attributes["category"],
        subtype=attributes.get("subtype"),
        primary_color=attributes.get("primary_color"),
        primary_hex=attributes.get("primary_hex"),
        secondary_hex=attributes.get("secondary_hex"),
        pattern=attributes.get("pattern"),
        material=attributes.get("material"),
        warmth=attributes.get("warmth"),
        formality=attributes.get("formality"),
        graphic=attributes.get("graphic"),
        seasons=tuple(attributes.get("seasons") or ()),
        transient=True,
    )


async def load_pieces(
    session: AsyncSession, day: date
) -> tuple[list[closet.Piece], dict[str, Garment], dict[str, str]]:
    """The active garments as pieces, the rows by id, and the ids with a
    photo, each mapped to its cutout state. Last worn and the month's wears
    count up to `day`."""
    rows = (
        await session.scalars(
            select(Garment).where(
                Garment.status == GarmentStatus.ACTIVE,
                Garment.category.is_not(None),
            )
        )
    ).all()
    ids = [row.id for row in rows]
    if not ids:
        return [], {}, {}
    since = day - timedelta(days=WEARS_WINDOW_DAYS)
    worn = (
        await session.execute(
            select(
                Wear.garment_id,
                func.max(Wear.worn_on),
                func.count(Wear.id).filter(Wear.worn_on > since),
            )
            .where(Wear.garment_id.in_(ids), Wear.worn_on <= day)
            .group_by(Wear.garment_id)
        )
    ).all()
    by_id = {garment_id: (last, count) for garment_id, last, count in worn}
    photos = await image_states(session, list(ids))
    dirty = await derived_dirty(session, rows)
    pieces = [
        _piece(row, *by_id.get(row.id, (None, 0)), dirty=row.id in dirty)
        for row in rows
    ]
    return (
        pieces,
        {str(row.id): row for row in rows},
        {str(i): state for i, state in photos.items()},
    )


def pieces_from(
    snapshot: closet_snapshot.ClosetSnapshot, day: date
) -> tuple[list[closet.Piece], dict[str, Garment], dict[str, str]]:
    """`load_pieces` answered from a snapshot, without a query."""
    rows = snapshot.rows()
    if not rows:
        return [], {}, {}
    stats = snapshot.wear_stats(day)
    dirty = snapshot.dirty_ids()
    pieces = [
        _piece(row, *stats.get(gid, (None, 0)), dirty=gid in dirty)
        for gid, row in rows.items()
    ]
    return (
        pieces,
        {str(gid): row for gid, row in rows.items()},
        {str(i): snapshot.cutouts.get(i, "none") for i in snapshot.photos & set(rows)},
    )


async def worn_outfits(
    session: AsyncSession, since: date, until: date
) -> list[tuple[date, list[tuple[str, str]]]]:
    """Outfits worn (not turned down) from `since` up to `until`, as
    `(worn_on, [(slot, garment id)])`."""
    rows = (
        await session.execute(
            select(
                Outfit.id, Outfit.worn_on, OutfitGarment.slot, OutfitGarment.garment_id
            )
            .join(OutfitGarment, OutfitGarment.outfit_id == Outfit.id)
            .where(
                Outfit.not_this.is_(None),
                Outfit.worn_on >= since,
                Outfit.worn_on <= until,
            )
        )
    ).all()
    grouped: dict[uuid.UUID, tuple[date, list[tuple[str, str]]]] = {}
    for outfit_id, worn_on, slot, garment_id in rows:
        grouped.setdefault(outfit_id, (worn_on, []))[1].append(
            (slot.value, str(garment_id))
        )
    return list(grouped.values())


async def worn_history(
    session: AsyncSession, since: date, until: date
) -> list[closet.ProjectedDay]:
    """What was actually worn from `since` to `until`, one `ProjectedDay` per
    outfit, plus a day that has wears but no outfit (its garments only)."""
    out = [
        closet.ProjectedDay(
            worn_on,
            frozenset(garment for _, garment in slots),
            closet.outfit_key(slots),
        )
        for worn_on, slots in await worn_outfits(session, since, until)
    ]
    covered = {p.day for p in out}
    rows = (
        await session.execute(
            select(Wear.worn_on, Wear.garment_id, Garment.category)
            .join(Garment, Garment.id == Wear.garment_id)
            .where(Wear.worn_on >= since, Wear.worn_on <= until)
        )
    ).all()
    loose: dict[date, list[tuple[str, str]]] = {}
    for worn_on, garment_id, category in rows:
        if worn_on not in covered and category is not None:
            loose.setdefault(worn_on, []).append((category.value, str(garment_id)))
    for worn_on, slots in loose.items():
        out.append(
            closet.ProjectedDay(
                worn_on,
                frozenset(garment for _, garment in slots),
                closet.outfit_key(slots),
            )
        )
    return out


async def declined_today(
    session: AsyncSession, day: date, occasion: str, bike: bool
) -> set[frozenset[str]]:
    """The keys of the outfits turned down today for this occasion and
    bike, so a second Not this cannot bring the first one back."""
    rows = (
        await session.execute(
            select(Outfit.id, OutfitGarment.slot, OutfitGarment.garment_id)
            .join(OutfitGarment, OutfitGarment.outfit_id == Outfit.id)
            .where(
                Outfit.not_this.is_not(None),
                Outfit.worn_on == day,
                Outfit.occasion == occasion,
                Outfit.bike == bike,
            )
        )
    ).all()
    grouped: dict[uuid.UUID, list[tuple[str, str]]] = {}
    for outfit_id, slot, garment_id in rows:
        grouped.setdefault(outfit_id, []).append((slot.value, str(garment_id)))
    return {closet.outfit_key(slots) for slots in grouped.values()}


async def recent_not_this(session: AsyncSession) -> list[str]:
    """The Not-this reasons, newest first, as many as the prompt reads."""
    reasons = await session.scalars(
        select(Outfit.not_this)
        .where(Outfit.not_this.is_not(None))
        .order_by(Outfit.created_at.desc())
        .limit(closet_rank.NOT_THIS_RECENT)
    )
    return [reason for reason in reasons if reason is not None]


async def feedback_in_force(
    session: AsyncSession, day: date, occasion: str | None = None
) -> list[tuple[GarmentFeedback, str]]:
    """The piece feedback in force on `day`, newest first, each with the
    piece's name: the rows for that day (every occasion) and the
    `never_for_occasion` rows (for `occasion`, or every occasion when None).
    Active garments only: a packed or sold piece is not in the pool anyway."""
    scope = (GarmentFeedback.day == day) | (
        (GarmentFeedback.kind == GarmentFeedbackKind.NEVER_FOR_OCCASION)
        & (True if occasion is None else GarmentFeedback.occasion == occasion)
    )
    rows = (
        await session.execute(
            select(
                GarmentFeedback,
                Garment.name,
                Garment.subtype,
                Garment.color_name,
                Garment.primary_color,
            )
            .join(Garment, Garment.id == GarmentFeedback.garment_id)
            .where(scope, Garment.status == GarmentStatus.ACTIVE)
            .order_by(GarmentFeedback.created_at.desc(), GarmentFeedback.id)
        )
    ).all()
    found = []
    for row, name, subtype, colour, primary in rows:
        label = name or " ".join(p for p in (colour or primary, subtype) if p)
        found.append((row, label or "unnamed piece"))
    return found


async def worn_today(session: AsyncSession, day: date) -> dict[str, Any] | None:
    row = await session.scalar(
        select(Outfit)
        .where(Outfit.worn_on == day, Outfit.not_this.is_(None))
        .order_by(Outfit.created_at.desc())
        .limit(1)
    )
    if row is None:
        return None
    garments = (
        await session.execute(
            select(OutfitGarment.slot, OutfitGarment.garment_id).where(
                OutfitGarment.outfit_id == row.id
            )
        )
    ).all()
    return {
        "id": str(row.id),
        "occasion": row.occasion,
        "bike": row.bike,
        "source": row.source.value,
        "garments": [{"slot": s.value, "id": str(g)} for s, g in garments],
    }


async def require_active(session: AsyncSession, ids: list[uuid.UUID]) -> None:
    """422 unless every id is an active garment in the closet."""
    statuses = dict(
        (
            await session.execute(
                select(Garment.id, Garment.status).where(Garment.id.in_(ids))
            )
        ).all()
    )
    if set(statuses) != set(ids):
        raise _unprocessable("Save the garment from the photo as owned first")
    if any(status != GarmentStatus.ACTIVE for status in statuses.values()):
        raise _unprocessable("Only an active garment can be worn or turned down")


def defaults_for(profile: dict[str, Any], day: date) -> tuple[str, bool]:
    """The profile's default occasion and bike for `day` (Monday first)."""
    week = profile.get("weekly_occasions") or DEFAULT_WEEK
    bikes = profile.get("weekly_bike") or [False] * 7
    occasion = week[day.weekday()] if len(week) == 7 else DEFAULT_WEEK[day.weekday()]
    bike = bool(bikes[day.weekday()]) if len(bikes) == 7 else False
    return (occasion if occasion in OCCASIONS else "weekend"), bike


def effective(
    profile: dict[str, Any], override: ClosetDayOverride | None, day: date
) -> tuple[str, bool]:
    """The occasion and bike for `day`: the override's fields, each falling
    back on its own to the weekly pattern when NULL."""
    occasion, bike = defaults_for(profile, day)
    if override is not None:
        if override.occasion in OCCASIONS:
            occasion = override.occasion
        if override.bike is not None:
            bike = override.bike
    return occasion, bike


async def load_override(session: AsyncSession, day: date) -> ClosetDayOverride | None:
    return await session.get(ClosetDayOverride, day)


def _tile(
    slot: str, piece: closet.Piece, day: date, bike: bool, photos: dict[str, str], rows
) -> dict[str, Any]:
    row = rows.get(piece.id)
    image = (
        _image_url(row, piece.id in photos, photos.get(piece.id, "none"))
        if row is not None
        else None
    )
    return {
        "slot": slot,
        "id": piece.id,
        "name": piece.name,
        "primary_color": piece.primary_color,
        "color_name": piece.color_name,
        "primary_hex": piece.primary_hex,
        "secondary_hex": piece.secondary_hex,
        "image": image,
        "cutout_luma": cutout_luma_of(photos.get(piece.id)) if image else None,
        "qualifier": closet.qualifier(piece, slot, day, bike),
        "transient": piece.transient,
    }


def _outfit_out(outfit, day, bike, photos, rows) -> dict[str, Any]:
    return {
        "garments": [
            _tile(slot, piece, day, bike, photos, rows) for slot, piece in outfit.pieces
        ],
        "reason": outfit.reason,
        "ranked_by": outfit.ranked_by,
    }


def _weather_out(read: closet.WeatherRead, bike: bool, day: date) -> dict[str, Any]:
    return {
        "low": read.low,
        "high": read.high,
        "swing": read.swing,
        "wet": read.wet,
        "snow": read.snow,
        "forecast": read.forecast,
        "sentence": closet.read_sentence(read, bike, f"{day:%B}"),
        "hours": [{"label": label, "temp": temp} for label, temp in read.hours],
    }


async def shortlist_images(
    session: AsyncSession,
    found: closet.Candidates,
    cache: dict[str, bytes | None] | None = None,
) -> tuple[list[int], list[Image]]:
    """The numbers and thumbnails to send with the ranking prompt, in the
    order they are sent. A photo that cannot be shrunk is left out, its
    piece ranked from text; so is anything past the byte budget. `cache`
    (id to its thumbnail, None when it cannot be shrunk) is shared across the
    days of one weekly run, so a piece's photo is read and resized once."""
    cache = {} if cache is None else cache
    listed = closet_rank.numbered(found)
    ids = {piece.id for _, piece in listed if not piece.transient}
    if not ids:
        return [], []
    missing = [uuid.UUID(i) for i in ids if i not in cache]
    stored = (
        dict(
            (
                await session.execute(
                    select(GarmentImage.garment_id, GarmentImage.webp).where(
                        GarmentImage.garment_id.in_(missing)
                    )
                )
            ).all()
        )
        if missing
        else {}
    )
    for gid in missing:
        if gid not in stored:
            cache[str(gid)] = None  # no photo
    have = {str(k) for k in stored} | {i for i in ids if cache.get(i) is not None}
    sized: dict[int, bytes] = {}
    for index in closet_rank.image_picks(found, have):
        piece_id = listed[index][1].id
        if piece_id not in cache:
            try:
                cache[piece_id] = await asyncio.to_thread(
                    resize_webp, stored[uuid.UUID(piece_id)], THUMB_EDGE
                )
            except Exception:  # one bad photo must not cost the rest
                logger.warning("closet rank image %s unreadable", piece_id)
                cache[piece_id] = None
        photo = cache[piece_id]
        if photo is not None:
            sized[index] = photo
    kept = closet_rank.within_budget(
        list(sized), {i: len(data) for i, data in sized.items()}
    )
    return kept, [Image("image/webp", sized[i]) for i in kept]


async def stored(
    session: AsyncSession, day: date, occasion: str, bike: bool
) -> dict[str, Any] | None:
    row = await session.get(OutfitPlan, (day, occasion, bike))
    return dict(row.body) if row is not None else None


def _day_out(profile: dict[str, Any], day: date, row: ClosetDayOverride | None):
    occasion, bike = effective(profile, row, day)
    return {
        "day": day,
        "occasion": occasion,
        "bike": bike,
        "override": (
            None if row is None else {"occasion": row.occasion, "bike": row.bike}
        ),
    }


def _check_override_day(deps: TodayDeps, day: date) -> None:
    if not deps.today() <= day <= deps.today() + timedelta(days=OVERRIDE_DAYS_AHEAD):
        raise _unprocessable(
            f"day must be today or up to {OVERRIDE_DAYS_AHEAD} days ahead"
        )
