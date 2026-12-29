"""Saved trips: list, read, create, edit, delete, plan, swap and check
(#846, epic #814).

A trip is the dates and per-day inputs the owner types, kept in
`closet_trips` (migration 0046). Design:
docs/planning/2026-12-14-closet-saved-trips-design.md. Admin only, like the
rest of `/api/closet`. Every write reads the trip row `FOR UPDATE`
(`populate_existing`), so two phones editing one trip serialise. Garments are
referenced by id inside JSON, never by foreign key.

Rain and snow (#1291) are stored as `"wet": true` and `"snow": true` on a
`days` entry and a plan day, written only when true. The read adds what the
plan does not store: each day's too-cold slots and each packed piece's
needs-washing mark, both from the current garments.

Pack light (#1290) is stored as `"pack_light": true` on each entry of the
trip's `days`, written only when on; the plan records which way it was made.

Plan: `POST /trips/{id}/plan` runs the pure trip planner over the active
closet and stores ids only; a re-plan keeps the swaps and ticks that still
hold. Swap: `PUT /trips/{id}/swaps` replaces one slot of one day with a piece
from that day's own pool, and `GET /trips/{id}/pool?day=&slot=` lists that
pool (#847). Check: `PUT /trips/{id}/checked` ticks or unticks a
piece on the packing list. Swaps and ticks live on the trip row, and none of
these routes writes a garment, an outfit or a wear.
"""

from __future__ import annotations

import uuid
from collections.abc import Sequence
from datetime import date, timedelta
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy import exists, select
from sqlalchemy.ext.asyncio import AsyncSession

from closet.domain import OCCASIONS, SLOT_ORDER, Piece
from closet.today.reading import load_pieces
from closet.trip import (
    TripDay,
    TripPlan,
    day_pool,
    missed_limits,
    plan_trip,
    too_cold,
)
from closet.trips_schemas import (
    CheckIn,
    PoolPiece,
    SwapIn,
    TripIn,
    TripOut,
    TripPatch,
    TripSummary,
)
from closet.wardrobe.base import LAUNDRY_STATUSES
from closet.wardrobe.garment_out import _image_url, cutout_luma_of, photo_state
from closet.wardrobe.wash import derived_dirty
from core.auth import require_admin
from core.deps import get_session
from models import ClosetTrip, Garment, GarmentImage, GarmentStatus

MAX_NAME = 80
MAX_DAYS = 31
MIN_F, MAX_F = -60, 130
NO_SUCH_TRIP = "No such trip"
NOT_PLANNED = "Plan the trip first"
DAY_KEYS = ("day", "occasion", "low", "high")
# Booleans a day keeps only when true, and the word a refusal uses for each.
WEATHER_FLAGS = {"wet": "Rain", "snow": "Snow"}


def _unprocessable(detail: str) -> HTTPException:
    return HTTPException(status_code=422, detail=detail)


# --- validation ------------------------------------------------------------------


def _is_int(value: Any) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def clean_name(value: Any) -> str:
    if not isinstance(value, str):
        raise _unprocessable("A trip needs a name")
    name = value.strip()
    if not name or len(name) > MAX_NAME:
        raise _unprocessable(f"A trip's name is 1 to {MAX_NAME} characters")
    return name


def clean_date(value: Any, label: str) -> date:
    if value is None:
        raise _unprocessable(f"A trip needs {label}")
    if isinstance(value, str) and len(value) == 10:
        try:
            parsed = date.fromisoformat(value)
        except ValueError:
            pass
        else:
            if value == parsed.isoformat():
                return parsed
    raise _unprocessable(f"The {label} is a date like 2026-01-31")


def clean_laundry(value: Any) -> int | None:
    if value is None:
        return None
    if not _is_int(value) or not 1 <= value <= MAX_DAYS:
        raise _unprocessable(f"Laundry every is empty or 1 to {MAX_DAYS} days")
    return value


def clean_days(raw: Any, starts_on: date, ends_on: date) -> list[dict[str, Any]]:
    """The stored `days` (ISO dates): one entry per date from `starts_on` to
    `ends_on`, in order, each with a known occasion and whole-degree F range."""
    if raw is None:
        raise _unprocessable("A trip needs its days")
    if not isinstance(raw, list) or not all(isinstance(e, dict) for e in raw):
        raise _unprocessable("The days are a list of objects, one per date")
    span = (ends_on - starts_on).days + 1
    if span > MAX_DAYS:
        raise _unprocessable(f"A trip is at most {MAX_DAYS} days")
    expected = [starts_on + timedelta(days=n) for n in range(span)]
    given = [entry.get("day") for entry in raw]
    if given != [d.isoformat() for d in expected]:
        raise _unprocessable(
            "Give one entry per date, from the start to the end, in order"
        )
    out: list[dict[str, Any]] = []
    for entry in raw:
        iso = entry["day"]
        if entry.get("occasion") not in OCCASIONS:
            raise _unprocessable(
                f"The occasion for {iso} is one of {', '.join(OCCASIONS)}"
            )
        low: Any = entry.get("low")
        high: Any = entry.get("high")
        if not (
            _is_int(low)
            and _is_int(high)
            and MIN_F <= low <= MAX_F
            and MIN_F <= high <= MAX_F
        ):
            raise _unprocessable(
                f"The temperatures for {iso} are whole degrees F, {MIN_F} to {MAX_F}"
            )
        if low > high:
            raise _unprocessable(f"The low for {iso} is above the high")
        day = {"day": iso, "occasion": entry["occasion"], "low": low, "high": high}
        for key, word in WEATHER_FLAGS.items():
            flag = entry.get(key, False)
            if not isinstance(flag, bool):
                raise _unprocessable(f"{word} for {iso} is true or false")
            if flag:
                day[key] = True
        out.append(day)
    return out


def clean_pack_light(value: Any) -> bool:
    if not isinstance(value, bool):
        raise _unprocessable("Pack light is true or false")
    return value


def validate(
    name: Any,
    starts_on: Any,
    ends_on: Any,
    days: Any,
    laundry_every: Any,
    pack_light: Any,
) -> dict[str, Any]:
    """The column values for a whole trip, or a 422. `days` are dicts."""
    clean = clean_name(name)
    start = clean_date(starts_on, "start date")
    end = clean_date(ends_on, "end date")
    if end < start:
        raise _unprocessable("A trip cannot end before it starts")
    entries = clean_days(days, start, end)
    laundry = clean_laundry(laundry_every)
    if clean_pack_light(pack_light):
        entries = [{**entry, "pack_light": True} for entry in entries]
    return {
        "name": clean,
        "starts_on": start,
        "ends_on": end,
        "days": entries,
        "laundry_every": laundry,
    }


# --- read --------------------------------------------------------------------------


def trip_pack_light(trip: ClosetTrip) -> bool:
    """The trip's Pack light setting, kept on its `days` entries; a trip saved
    without it is off."""
    return any(entry.get("pack_light") for entry in trip.days)


def day_fields(entry: dict[str, Any]) -> dict[str, Any]:
    """One day's inputs from a `days` entry or a plan day: `DAY_KEYS` and the
    weather flags, false where the entry has none."""
    return {
        **{key: entry.get(key) for key in DAY_KEYS},
        **{key: bool(entry.get(key)) for key in WEATHER_FLAGS},
    }


def trip_day(entry: dict[str, Any]) -> TripDay:
    """The solver's day for a `days` entry or a plan day."""
    return TripDay(
        date.fromisoformat(entry["day"]),
        entry["occasion"],
        entry["low"],
        entry["high"],
        wet=bool(entry.get("wet")),
        snow=bool(entry.get("snow")),
    )


def is_stale(trip: ClosetTrip) -> bool:
    """The stored plan was made from other days, laundry interval or Pack light
    setting than the trip holds now (days compared field by field; a plan
    without the setting counts as off). No plan is never stale."""
    plan = trip.plan
    if not plan:
        return False
    if plan.get("laundry_every") != trip.laundry_every:
        return True
    if bool(plan.get("pack_light")) != trip_pack_light(trip):
        return True
    made = [day_fields(entry) for entry in plan.get("days") or []]
    return made != [day_fields(entry) for entry in trip.days]


def effective_days(
    trip: ClosetTrip,
) -> list[tuple[dict[str, Any], dict[str, str], set[str]]]:
    """Each planned day as `(plan entry, effective outfit, swapped slots)`:
    the plan's `{slot: id}` with the day's swaps applied. A swap for a slot
    the plan outfit lacks adds it; a swap for a day not in the plan is
    ignored. Empty until the trip is planned."""
    if not trip.plan:
        return []
    swaps = trip.swaps or {}
    out = []
    for entry in trip.plan.get("days") or []:
        mine = dict(swaps.get(entry["day"]) or {})
        outfit = {**(entry.get("outfit") or {}), **mine}
        out.append((entry, outfit, set(mine)))
    return out


def day_gaps(entry: dict[str, Any], outfit: dict[str, str]) -> list[str]:
    """The plan's gaps for a day, less any slot a swap has since filled."""
    return [slot for slot in entry.get("gaps") or [] if slot not in outfit]


def packing_ids(trip: ClosetTrip) -> dict[str, dict[str, list[str]]]:
    """The packing list as `{slot: {garment_id: [iso days worn]}}`, from the
    effective outfits. Slots are in `SLOT_ORDER` (empty ones left out), days
    sorted."""
    worn: dict[str, dict[str, list[str]]] = {}
    for entry, outfit, _ in effective_days(trip):
        for slot, gid in outfit.items():
            worn.setdefault(slot, {}).setdefault(gid, []).append(entry["day"])
    return {
        slot: {gid: sorted(days) for gid, days in worn[slot].items()}
        for slot in SLOT_ORDER
        if slot in worn
    }


def _packed_set(trip: ClosetTrip) -> set[str]:
    return {gid for items in packing_ids(trip).values() for gid in items}


def missed(trip: ClosetTrip) -> list[dict[str, Any]]:
    """The limits the effective outfits (swaps applied) break, counted against
    the laundry interval the plan was made with. Empty unless the plan was made
    with Pack light off: a Pack light plan repeats by design, and an older plan
    (no setting) was not made to the limits."""
    plan = trip.plan
    if not plan or plan.get("pack_light") is not False:
        return []
    worn = {
        slot: [[date.fromisoformat(d) for d in days] for days in items.values()]
        for slot, items in packing_ids(trip).items()
    }
    return [
        {"slot": slot, "limit": limit}
        for slot, limit in missed_limits(worn, plan.get("laundry_every"))
    ]


def read_summary(trip: ClosetTrip) -> dict[str, Any]:
    """A summary body. The counts come from the stored plan alone, so a list
    of trips needs no garment query."""
    packed = _packed_set(trip)
    return {
        "id": trip.id,
        "name": trip.name,
        "starts_on": trip.starts_on,
        "ends_on": trip.ends_on,
        "laundry_every": trip.laundry_every,
        "pack_light": trip_pack_light(trip),
        "created_at": trip.created_at,
        "day_count": len(trip.days),
        "planned": trip.plan is not None,
        "stale": is_stale(trip),
        "packed_count": len(packed),
        "checked_count": len(packed & set(trip.checked or [])),
        "gap_count": sum(
            len(day_gaps(entry, outfit)) for entry, outfit, _ in effective_days(trip)
        ),
    }


def _uuid(value: str) -> uuid.UUID | None:
    try:
        return uuid.UUID(value)
    except ValueError:
        return None


async def _garments(
    session: AsyncSession, ids: set[str]
) -> dict[str, tuple[Garment, bool, str | None]]:
    """The garment rows (any status) for `ids`, each with its photo flag and
    cutout state, in one statement."""
    keys = [k for k in (_uuid(i) for i in ids) if k is not None]
    if not keys:
        return {}
    has_photo = exists().where(GarmentImage.garment_id == Garment.id)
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
    rows = await session.execute(
        select(Garment, has_photo, state, luma).where(Garment.id.in_(keys))
    )
    return {
        str(g.id): (g, bool(photo), photo_state(cutout, measured))
        for g, photo, cutout, measured in rows
    }


def _piece_fields(
    gid: str, found: dict[str, tuple[Garment, bool, str | None]], slot: str
) -> dict[str, Any]:
    """The shared piece fields; a garment gone from the closet shows by id."""
    if gid not in found:
        return {
            "id": gid,
            "name": None,
            "image": None,
            "cutout_luma": None,
            "primary_hex": None,
            "available": False,
            "status": None,
        }
    garment, photo, cutout = found[gid]
    return {
        "id": gid,
        "name": garment.name,
        "image": _image_url(garment, photo, cutout or "none"),
        "cutout_luma": cutout_luma_of(cutout) if photo else None,
        "primary_hex": garment.primary_hex,
        "available": garment.status == GarmentStatus.ACTIVE
        and garment.category is not None
        and garment.category.value == slot,
        "status": garment.status.value,
    }


async def read_trips(
    session: AsyncSession, trips: Sequence[ClosetTrip]
) -> list[dict[str, Any]]:
    """The `TripOut` bodies for `trips`: one garments statement for every id
    the plans use, and one wash read, however many trips."""
    ids = {gid for trip in trips for gid in _packed_set(trip)}
    found = await _garments(session, ids)
    dirty = await derived_dirty(session, [row for row, _, _ in found.values()])
    # In the wash: put in the hamper by hand, or worn out (#832).
    unwashed = {
        gid
        for gid, (row, _, _) in found.items()
        # A listed or gone piece has no laundry, whatever stamp it still has.
        if row.status in LAUNDRY_STATUSES
        and (row.in_hamper_since is not None or row.id in dirty)
    }
    warmth = {gid: row.warmth for gid, (row, _, _) in found.items()}
    bodies = []
    for trip in trips:
        checked = set(trip.checked or [])
        packing = []
        for slot, items in packing_ids(trip).items():
            pieces = [
                {
                    **_piece_fields(gid, found, slot),
                    "days": days,
                    "checked": gid in checked,
                    "needs_washing": gid in unwashed,
                }
                for gid, days in items.items()
            ]
            pieces.sort(
                key=lambda p: (-len(p["days"]), (p["name"] or "").lower(), p["id"])
            )
            packing.append({"slot": slot, "items": pieces})
        day_plans = []
        for entry, outfit, swapped in effective_days(trip):
            outfit_pieces = []
            for slot in SLOT_ORDER:
                if slot not in outfit:
                    continue
                fields = _piece_fields(outfit[slot], found, slot)
                fields.pop("status")
                outfit_pieces.append(
                    {"slot": slot, **fields, "swapped": slot in swapped}
                )
            day_plans.append(
                {
                    **day_fields(entry),
                    "cold": list(
                        too_cold(
                            trip_day(entry),
                            {slot: warmth.get(gid) for slot, gid in outfit.items()},
                        )
                    ),
                    "outfit": outfit_pieces,
                    "relaxed": entry.get("relaxed") or {},
                    "gaps": day_gaps(entry, outfit),
                }
            )
        bodies.append(
            {
                **read_summary(trip),
                "days": [day_fields(e) for e in trip.days],
                "packing": packing,
                "day_plans": day_plans,
                "missed": missed(trip),
            }
        )
    return bodies


async def read_trip(session: AsyncSession, trip: ClosetTrip) -> dict[str, Any]:
    return (await read_trips(session, [trip]))[0]


# --- plan --------------------------------------------------------------------------


def plan_json(
    plan: TripPlan, laundry_every: int | None, pack_light: bool
) -> dict[str, Any]:
    """The stored plan: ids as strings, dates as ISO, no names."""
    days = []
    for day in plan.days:
        pieces = day.outfit.pieces if day.outfit else ()
        flags = {"wet": day.read.wet, "snow": day.read.snow}
        days.append(
            {
                **{key: True for key, on in flags.items() if on},
                "day": day.day.isoformat(),
                "occasion": day.occasion,
                "low": day.read.low,
                "high": day.read.high,
                "outfit": {slot: piece.id for slot, piece in pieces},
                "relaxed": {slot: list(s) for slot, s in day.relaxed.items()},
                "gaps": list(day.gaps),
            }
        )
    return {
        "laundry_every": laundry_every,
        "pack_light": pack_light,
        "days": days,
        "capsule": [
            {
                "slot": item.slot,
                "id": item.piece.id,
                "days": [d.isoformat() for d in item.days],
            }
            for item in plan.capsule
        ],
    }


def kept_swaps(
    swaps: dict[str, dict[str, str]],
    trip_days: dict[str, TripDay],
    pieces: Sequence[Piece],
) -> dict[str, dict[str, str]]:
    """The swaps still valid against freshly loaded pieces: the day is still
    in the trip and the piece is in that day's pool for the slot (so it is
    active and fits)."""
    kept: dict[str, dict[str, str]] = {}
    for iso, slots in (swaps or {}).items():
        day = trip_days.get(iso)
        if day is None:
            continue
        for slot, gid in slots.items():
            try:
                pool = day_pool(pieces, day, slot)
            except ValueError:
                continue
            if any(s.piece.id == gid for s in pool):
                kept.setdefault(iso, {})[slot] = gid
    return kept


# --- router ------------------------------------------------------------------------


router = APIRouter(
    prefix="/api/closet",
    tags=["closet"],
    dependencies=[Depends(require_admin)],
)


async def locked(session: AsyncSession, trip_id: uuid.UUID) -> ClosetTrip:
    trip = await session.scalar(
        select(ClosetTrip)
        .where(ClosetTrip.id == trip_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if trip is None:
        raise HTTPException(status_code=404, detail=NO_SUCH_TRIP)
    return trip


@router.get("/trips", response_model=list[TripSummary])
async def list_trips(
    session: AsyncSession = Depends(get_session),
) -> list[dict[str, Any]]:
    rows = await session.scalars(
        select(ClosetTrip).order_by(
            ClosetTrip.starts_on.desc(), ClosetTrip.created_at.desc(), ClosetTrip.id
        )
    )
    return [read_summary(trip) for trip in rows]


@router.post("/trips", response_model=TripOut, status_code=201)
async def create_trip(
    fields: TripIn, session: AsyncSession = Depends(get_session)
) -> dict[str, Any]:
    values = validate(
        fields.name,
        fields.starts_on,
        fields.ends_on,
        fields.days,
        fields.laundry_every,
        fields.pack_light,
    )
    trip = ClosetTrip(id=uuid.uuid4(), swaps={}, checked=[], **values)
    session.add(trip)
    await session.commit()
    await session.refresh(trip)
    return await read_trip(session, trip)


@router.get("/trips/{trip_id}", response_model=TripOut)
async def get_trip(
    trip_id: uuid.UUID, session: AsyncSession = Depends(get_session)
) -> dict[str, Any]:
    trip = await session.get(ClosetTrip, trip_id)
    if trip is None:
        raise HTTPException(status_code=404, detail=NO_SUCH_TRIP)
    return await read_trip(session, trip)


@router.post("/trips/{trip_id}/plan", response_model=TripOut)
async def plan_route(
    trip_id: uuid.UUID, session: AsyncSession = Depends(get_session)
) -> dict[str, Any]:
    """Plan or re-plan: pure compute, no HTTP, so the row lock is simply
    held to the commit. Swaps and ticks that still hold are kept."""
    trip = await locked(session, trip_id)
    pieces, _, _ = await load_pieces(session, trip.starts_on)
    days = [trip_day(d) for d in trip.days]
    pack_light = trip_pack_light(trip)
    plan = plan_trip(pieces, days, trip.laundry_every, pack_light=pack_light)
    trip.plan = plan_json(plan, trip.laundry_every, pack_light)
    trip.swaps = kept_swaps(trip.swaps, {d.day.isoformat(): d for d in days}, pieces)
    packed = _packed_set(trip)
    trip.checked = [gid for gid in trip.checked or [] if gid in packed]
    await session.commit()
    await session.refresh(trip)
    return await read_trip(session, trip)


@router.put("/trips/{trip_id}/swaps", response_model=TripOut)
async def swap_route(
    trip_id: uuid.UUID,
    fields: SwapIn,
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    """Swap one slot of one day for another piece from that day's own
    pool, or clear the swap with a null id. Garments are read only."""
    trip = await locked(session, trip_id)
    if not trip.plan:
        raise _unprocessable(NOT_PLANNED)
    day, slot, gid = fields.day, fields.slot, fields.garment_id
    entry = next((e for e in trip.plan.get("days") or [] if e["day"] == day), None)
    if not isinstance(day, str) or entry is None:
        raise _unprocessable("That day is not in the plan")
    if not isinstance(slot, str) or slot not in SLOT_ORDER:
        raise _unprocessable("That is not a slot")
    swaps = {iso: dict(slots) for iso, slots in (trip.swaps or {}).items()}
    if gid is None:
        swaps.get(day, {}).pop(slot, None)
    else:
        key = _uuid(gid) if isinstance(gid, str) else None
        if key is None:
            raise _unprocessable("The garment id is not valid")
        pieces, _, _ = await load_pieces(session, trip.starts_on)
        try:
            pool = day_pool(pieces, trip_day(entry), slot)
        except ValueError:
            raise _unprocessable(f"{day} has no {slot} slot") from None
        if not any(s.piece.id == str(key) for s in pool):
            raise _unprocessable(
                "That piece is not active or does not fit that day and slot"
            )
        if (entry.get("outfit") or {}).get(slot) == str(key):
            # The plan's own piece: no swap to keep.
            swaps.get(day, {}).pop(slot, None)
        else:
            swaps.setdefault(day, {})[slot] = str(key)
    trip.swaps = {iso: slots for iso, slots in swaps.items() if slots}
    await session.commit()
    await session.refresh(trip)
    return await read_trip(session, trip)


@router.get("/trips/{trip_id}/pool", response_model=list[PoolPiece])
async def pool_route(
    trip_id: uuid.UUID,
    day: str,
    slot: str,
    session: AsyncSession = Depends(get_session),
) -> list[dict[str, Any]]:
    """The ranked pieces `PUT /swaps` accepts for one day and slot: the
    same `day_pool` the swap validates against. Read only."""
    trip = await session.get(ClosetTrip, trip_id)
    if trip is None:
        raise HTTPException(status_code=404, detail=NO_SUCH_TRIP)
    if not trip.plan:
        raise _unprocessable(NOT_PLANNED)
    entry = next((e for e in trip.plan.get("days") or [] if e["day"] == day), None)
    if entry is None:
        raise _unprocessable("That day is not in the plan")
    if slot not in SLOT_ORDER:
        raise _unprocessable("That is not a slot")
    pieces, _, _ = await load_pieces(session, trip.starts_on)
    try:
        pool = day_pool(pieces, trip_day(entry), slot)
    except ValueError:
        raise _unprocessable(f"{day} has no {slot} slot") from None
    found = await _garments(session, {s.piece.id for s in pool})
    out = []
    for scored in pool:
        fields = _piece_fields(scored.piece.id, found, slot)
        out.append({k: fields[k] for k in PoolPiece.model_fields})
    return out


@router.put("/trips/{trip_id}/checked", response_model=TripOut)
async def check_route(
    trip_id: uuid.UUID,
    fields: CheckIn,
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    """Tick or untick a piece on the packing list. Idempotent."""
    trip = await locked(session, trip_id)
    if not trip.plan:
        raise _unprocessable(NOT_PLANNED)
    gid, checked = fields.garment_id, fields.checked
    key = _uuid(gid) if isinstance(gid, str) else None
    if key is None:
        raise _unprocessable("The garment id is not valid")
    if not isinstance(checked, bool):
        raise _unprocessable("Checked is true or false")
    gid = str(key)
    # An untick is allowed for any tick on file, even a piece a swap has
    # taken off the list; a tick needs the list.
    if gid not in _packed_set(trip) and (
        checked is not False or gid not in (trip.checked or [])
    ):
        raise _unprocessable("That piece is not on the packing list")
    ticks = list(trip.checked or [])
    if checked and gid not in ticks:
        ticks.append(gid)
    trip.checked = [g for g in ticks if checked or g != gid]
    await session.commit()
    await session.refresh(trip)
    return await read_trip(session, trip)


@router.patch("/trips/{trip_id}", response_model=TripOut)
async def patch_trip(
    trip_id: uuid.UUID,
    fields: TripPatch,
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    given = fields.model_fields_set
    for required in ("name", "days", "starts_on", "ends_on"):
        if required in given and getattr(fields, required) is None:
            raise _unprocessable(f"A trip's {required} cannot be cleared")
    trip = await locked(session, trip_id)
    values = validate(
        fields.name if "name" in given else trip.name,
        fields.starts_on if "starts_on" in given else trip.starts_on.isoformat(),
        fields.ends_on if "ends_on" in given else trip.ends_on.isoformat(),
        fields.days if "days" in given else trip.days,
        fields.laundry_every if "laundry_every" in given else trip.laundry_every,
        fields.pack_light if "pack_light" in given else trip_pack_light(trip),
    )
    for column, value in values.items():
        setattr(trip, column, value)
    await session.commit()
    await session.refresh(trip)
    return await read_trip(session, trip)


@router.delete("/trips/{trip_id}", status_code=204, response_model=None)
async def delete_trip(
    trip_id: uuid.UUID, session: AsyncSession = Depends(get_session)
) -> Response:
    trip = await locked(session, trip_id)
    await session.delete(trip)
    await session.commit()
    return Response(status_code=204)
