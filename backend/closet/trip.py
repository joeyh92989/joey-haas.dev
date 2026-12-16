"""Capsule solver for trip packing (#845): the fewest bottoms, shoes and layers
that dress every trip day, and a top per day (or per laundry interval).

Pure: it imports only the standard library and `closet`, reads no clock and
writes nothing. Home history (last worn, wears, the hamper) never reaches it.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass, replace
from datetime import date

from closet import domain as closet
from closet.domain import Candidates, Outfit, Piece, Request, Scored, WeatherRead

COVER_SLOTS = ("bottom", "shoes", "mid", "outer")  # the set-cover order


@dataclass(frozen=True)
class TripDay:
    """One day of the trip: its occasion and the typed low and high (F)."""

    day: date
    occasion: str
    low: int
    high: int


@dataclass(frozen=True)
class CapsuleItem:
    """A packed piece and the days it covers: every trip day whose pool for
    the slot holds it (for a top, the days it is worn)."""

    slot: str
    piece: Piece
    days: tuple[date, ...]


@dataclass(frozen=True)
class DayPlan:
    """One trip day's outfit from the capsule. `relaxed` maps a slot to the
    steps relaxed to fill it; `gaps` lists the slots the day needs but no
    piece fills. `outfit` is None only when nothing at all is wearable."""

    day: date
    occasion: str
    read: WeatherRead
    outfit: Outfit | None
    relaxed: dict[str, tuple[str, ...]]
    gaps: tuple[str, ...]


@dataclass(frozen=True)
class TripPlan:
    """The capsule (in `SLOT_ORDER`, then cover order) and the day plans."""

    capsule: tuple[CapsuleItem, ...]
    days: tuple[DayPlan, ...]

    @property
    def gaps(self) -> tuple[tuple[date, str], ...]:
        """Every `(day, slot)` the capsule cannot fill."""
        return tuple((d.day, slot) for d in self.days for slot in d.gaps)


@dataclass(frozen=True)
class _Day:
    """One day's neutral request, read, slots and ranked pools."""

    trip: TripDay
    request: Request
    read: WeatherRead
    slots: tuple[str, ...]
    ranked: dict[str, list[Scored]]
    relaxed: dict[str, tuple[str, ...]]
    targets: dict[str, int]


def _neutral(piece: Piece) -> Piece:
    """The piece with its home history wiped (D4)."""
    return replace(piece, last_worn=None, wears_30=0, in_hamper=False)


def _rank_key(item: Scored) -> tuple[bool, float, str, str]:
    """The sort `closet.domain.candidates` applies to a slot's pool."""
    piece = item.piece
    return (not closet.is_tagged(piece), -item.score, piece.name.lower(), piece.id)


def rank_pool(
    pool: Sequence[Piece], target: int, occasion: str, day: date, snow: bool
) -> list[Scored]:
    """A slot's pool scored and ordered exactly as `closet.domain.candidates` does
    (before its `CANDIDATES_PER_SLOT` cut): tagged first, then score, then
    name, then id."""
    found = [Scored(p, closet.score(p, target, occasion, day, snow)) for p in pool]
    return sorted(found, key=_rank_key)


def _day_inputs(trip: TripDay) -> tuple[Request, WeatherRead]:
    """The neutral request and typed read for one trip day."""
    request = Request(
        trip.day, trip.occasion, bike=False, repeat_top_days=0, repeat_outfit_weeks=0
    )
    read = WeatherRead(
        trip.low, trip.high, wet=False, snow=False, forecast=False, typed=True
    )
    return request, read


def _slot_ranked(
    pieces: Sequence[Piece],
    slot: str,
    trip: TripDay,
    request: Request,
    read: WeatherRead,
    target: int,
) -> tuple[list[Scored], tuple[str, ...]]:
    """One slot's ranked pool and the steps relaxed to fill it. Cover slots
    use strict pools and relax only an empty one (#1143); tops keep
    relax-to-MIN_POOL (one distinct piece per day)."""
    pool, steps = closet.slot_pool(
        pieces,
        slot,
        request,
        read,
        min_pool=1 if slot in COVER_SLOTS else closet.MIN_POOL,
    )
    return rank_pool(pool, target, trip.occasion, trip.day, read.snow), steps


def _build_day(trip: TripDay, pieces: Sequence[Piece]) -> _Day:
    request, read = _day_inputs(trip)
    slots, _ = closet.day_slots(request, read, pieces)
    goal = closet.targets(read, False)
    ranked: dict[str, list[Scored]] = {}
    relaxed: dict[str, tuple[str, ...]] = {}
    for slot in slots:
        ranked[slot], steps = _slot_ranked(
            pieces, slot, trip, request, read, goal[slot]
        )
        if steps:
            relaxed[slot] = steps
    return _Day(
        trip, request, read, tuple(slots), ranked, relaxed,
        {slot: goal[slot] for slot in slots},
    )  # fmt: skip


def day_pool(pieces: Sequence[Piece], trip: TripDay, slot: str) -> list[Scored]:
    """The ranked pool `plan_trip` draws on for one day and slot: transient
    pieces dropped, home history wiped, strict for the cover slots and
    relaxed as `plan_trip` does. Raises ValueError when the day has no such
    slot. Pure and deterministic."""
    neutral = [_neutral(p) for p in pieces if not p.transient]
    request, read = _day_inputs(trip)
    slots, _ = closet.day_slots(request, read, neutral)
    if slot not in slots:
        raise ValueError(f"{slot!r} is not a slot on {trip.day.isoformat()}")
    ranked, _ = _slot_ranked(
        neutral, slot, trip, request, read, closet.targets(read, False)[slot]
    )
    return ranked


def _cover_key(
    piece: Piece, scores: dict[int, float], uncovered: set[int]
) -> tuple[int, bool, float, str, str]:
    """A candidate's set-cover rank (lowest wins): the uncovered days it
    covers, tagged first (as `closet.domain.candidates` puts every tagged piece
    above every untagged one), their summed score, name, id."""
    fresh = uncovered & scores.keys()
    return (
        -len(fresh),
        not closet.is_tagged(piece),
        -sum(scores[i] for i in fresh),
        piece.name.lower(),
        piece.id,
    )


def _cover(slot: str, days: Sequence[_Day]) -> list[CapsuleItem]:
    """Greedy set cover of one slot. Each round takes the piece covering the
    most uncovered days; ties go to a tagged piece, then the higher summed
    score over those days, then name, then id."""
    scores: dict[str, dict[int, float]] = {}
    pieces: dict[str, Piece] = {}
    for i, day in enumerate(days):
        for item in day.ranked.get(slot, []):
            scores.setdefault(item.piece.id, {})[i] = item.score
            pieces[item.piece.id] = item.piece
    uncovered = {i for i, day in enumerate(days) if day.ranked.get(slot)}
    chosen: list[CapsuleItem] = []
    while uncovered:
        best = min(
            pieces, key=lambda pid: _cover_key(pieces[pid], scores[pid], uncovered)
        )
        uncovered -= scores[best].keys()
        covered = tuple(days[i].trip.day for i in sorted(scores[best]))
        chosen.append(CapsuleItem(slot, pieces[best], covered))
        del pieces[best]
    return chosen


def _tops(days: Sequence[_Day], laundry_every: int | None) -> dict[int, Piece | None]:
    """The top worn each day, by day index; None where no top fits."""
    packed: dict[str, Piece] = {}
    last_use: dict[str, date] = {}
    chosen: dict[int, Piece | None] = {}
    for i, day in enumerate(days):
        pool = [item.piece for item in day.ranked.get("top", [])]
        if not pool:
            chosen[i] = None
            continue
        fresh = [p for p in pool if p.id not in packed]
        held = [p for p in pool if p.id in packed]
        pick: Piece | None = None
        if laundry_every is None:
            pick = fresh[0] if fresh else None
        else:
            rested = [
                p for p in held if (day.trip.day - last_use[p.id]).days >= laundry_every
            ]
            pick = rested[0] if rested else (fresh[0] if fresh else None)
        if pick is None:
            # a short closet repeats its least recently used top
            pick = min(held, key=lambda p: last_use[p.id])  # stable: rank breaks ties
        packed[pick.id] = pick
        last_use[pick.id] = day.trip.day
        chosen[i] = pick
    return chosen


def plan_trip(
    pieces: Sequence[Piece],
    days: Sequence[TripDay],
    laundry_every: int | None = None,
) -> TripPlan:
    """Plan a trip: the capsule of pieces that dresses every day, and each
    day's outfit from it. Pieces are made neutral (no last worn, no wears,
    not in the hamper) and transient ones dropped; days are taken in date
    order. Each day's pools are strict for the cover slots, relaxed one step
    at a time only when a slot's strict pool is empty, and only until it holds
    a piece (`DayPlan.relaxed`);
    tops relax to `closet.domain.MIN_POOL`. Bottoms, shoes, mid and outer layers are
    chosen by greedy set cover; tops go one per day, reused once
    `laundry_every` days have passed (None: never reused while a fresh top
    fits). A day a slot cannot fill is a named gap. Pure and deterministic:
    it writes nothing."""
    if laundry_every is not None and laundry_every < 1:
        raise ValueError("laundry_every must be at least 1 (or None)")
    neutral = [_neutral(p) for p in pieces if not p.transient]
    built = [_build_day(t, neutral) for t in sorted(days, key=lambda t: t.day)]

    covers = {slot: _cover(slot, built) for slot in COVER_SLOTS}
    tops = _tops(built, laundry_every)

    top_days: dict[str, list[date]] = {}
    top_pieces: dict[str, Piece] = {}
    for i, piece in tops.items():
        if piece is not None:
            top_days.setdefault(piece.id, []).append(built[i].trip.day)
            top_pieces[piece.id] = piece
    covers["top"] = [
        CapsuleItem("top", top_pieces[pid], tuple(d)) for pid, d in top_days.items()
    ]

    capsule = tuple(item for slot in closet.SLOT_ORDER for item in covers.get(slot, []))
    packed = {slot: {item.piece.id for item in covers.get(slot, [])} for slot in covers}

    plans: list[DayPlan] = []
    for i, day in enumerate(built):
        by_slot: dict[str, list[Scored]] = {}
        gaps: list[str] = []
        for slot in day.slots:
            if slot == "top":
                top = tops[i]
                by_slot[slot] = [
                    s for s in day.ranked[slot] if top and s.piece.id == top.id
                ]
            else:
                by_slot[slot] = [
                    s for s in day.ranked[slot] if s.piece.id in packed[slot]
                ]
            if not by_slot[slot]:
                gaps.append(slot)
        found = Candidates(
            slots=day.slots,
            by_slot=by_slot,
            targets=day.targets,
            relaxed=dict(day.relaxed),
        )
        outfits = closet.template(found, count=1)
        plans.append(
            DayPlan(
                day=day.trip.day,
                occasion=day.trip.occasion,
                read=day.read,
                outfit=outfits[0] if outfits else None,
                relaxed=dict(day.relaxed),
                gaps=tuple(gaps),
            )
        )
    return TripPlan(capsule=capsule, days=tuple(plans))
