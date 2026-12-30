"""Capsule solver for trip packing (#845, #1290): the pieces that dress every
trip day and each day's outfit from them.

By default the outfits vary: a mid layer or bottom is worn on at most
`MID_DAY_LIMIT` / `BOTTOM_DAY_LIMIT` days, a top `TOP_WEAR_LIMIT` times between
washes, and the same mid and bottom are kept off consecutive days where the
pools allow. Pack light instead takes the fewest pieces. Shoes and outer layers
are the fewest either way. A limit never leaves a day undressed; `missed_limits`
names the ones a plan breaks.

A snow day's shoes come from the boots when its pool holds one, and shoes and
outer layers come from the warm enough pieces when there is one; `too_cold`
names the slots where what is worn still falls short.

Pure: it imports only the standard library and `closet`, reads no clock and
writes nothing. Home history (last worn, wears, the hamper) never reaches it.
"""

from __future__ import annotations

from collections import Counter, deque
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, replace
from datetime import date

from closet import domain as closet
from closet.domain import Candidates, Outfit, Piece, Request, Scored, WeatherRead

COVER_SLOTS = ("bottom", "shoes", "mid", "outer")  # the set-cover order
MID_DAY_LIMIT = 2  # days of one trip
BOTTOM_DAY_LIMIT = 2  # days of one trip
TOP_WEAR_LIMIT = 2  # wears since the last wash
# The slots with a day limit, in the order the arranging search reads them.
DAY_LIMITS = {"mid": MID_DAY_LIMIT, "bottom": BOTTOM_DAY_LIMIT}
# Pieces the arranging search may try before it keeps the best it has found.
ARRANGE_BUDGET = 4000
# Tops each pass of the top search may try before it keeps the best it has.
TOP_SEARCH_BUDGET = 1500
# Warmth steps below a day's target at which a slot's piece is too cold.
SHOE_COLD_STEPS = 2
OUTER_COLD_STEPS = 1
COLD_STEPS = {"shoes": SHOE_COLD_STEPS, "outer": OUTER_COLD_STEPS}
# A wear past the limit outweighs any number of unsuitable ones.
_OVER_COST = 1000

_Worn = dict[int, str]  # one slot: day index -> the id of the piece worn
_Pools = dict[int, list[str]]  # one slot: day index -> the ranked piece ids
# Top id -> (wears since its last wash, the day last worn).
_Wears = dict[str, tuple[int, date]]


@dataclass(frozen=True)
class TripDay:
    """One day of the trip: its occasion, the typed low and high (F), and
    whether it rains or snows."""

    day: date
    occasion: str
    low: int
    high: int
    wet: bool = False
    snow: bool = False


@dataclass(frozen=True)
class CapsuleItem:
    """A packed piece and its days. For a set-cover slot (shoes and outer, and
    bottom and mid under Pack light): every trip day whose pool for the slot
    holds it. Otherwise: the days it is worn."""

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
    """The capsule and the day plans. The capsule is in `SLOT_ORDER`, then
    cover order or first day worn."""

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
        trip.low, trip.high, wet=trip.wet, snow=trip.snow, forecast=False, typed=True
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
    relax-to-MIN_POOL (one distinct piece per day). Shoe and outer pools also
    reach past a strict pool for a boot or a warm piece (`_reach`)."""
    pool, steps = closet.slot_pool(
        pieces,
        slot,
        request,
        read,
        min_pool=1 if slot in COVER_SLOTS else closet.MIN_POOL,
    )
    if slot in COLD_STEPS:
        pool, steps = _reach(pieces, slot, request, read, target, pool, steps)
    return rank_pool(pool, target, trip.occasion, trip.day, read.snow), steps


def _short_of_warmth(slot: str, warmth: int, target: int) -> bool:
    return target - warmth >= COLD_STEPS[slot]


def _is_boot(piece: Piece) -> bool:
    """ "boot" in the name or subtype, the test `closet.domain.score` uses."""
    return "boot" in f"{piece.name} {piece.subtype or ''}".lower()


def _warm_enough(slot: str, piece: Piece, target: int) -> bool:
    return piece.warmth is not None and not _short_of_warmth(slot, piece.warmth, target)


def _reach(
    pieces: Sequence[Piece],
    slot: str,
    request: Request,
    read: WeatherRead,
    target: int,
    pool: list[Piece],
    steps: tuple[str, ...],
) -> tuple[list[Piece], tuple[str, ...]]:
    """A shoe or outer pool widened by the same relaxing, over only the pieces
    it lacks: boots on a snow day with none, then warm enough pieces (boots,
    when the day has them) when none of those is. A piece relaxing cannot
    admit stays out."""
    found = {p.id: p for p in pool}
    used = set(steps)

    def add(wanted: Sequence[Piece]) -> None:
        more, lifted = closet.slot_pool(wanted, slot, request, read, min_pool=1)
        found.update((p.id, p) for p in more)
        used.update(lifted)

    boots_only = False
    if slot == "shoes" and read.snow:
        if not any(_is_boot(p) for p in found.values()):
            add([p for p in pieces if _is_boot(p)])
        boots_only = any(_is_boot(p) for p in found.values())
    held = [p for p in found.values() if not boots_only or _is_boot(p)]
    if not any(_warm_enough(slot, p, target) for p in held):
        add(
            [
                p
                for p in pieces
                if _warm_enough(slot, p, target) and (not boots_only or _is_boot(p))
            ]
        )
    return list(found.values()), tuple(s for s in closet.RELAX_STEPS if s in used)


def _fitting(slot: str, ranked: list[Scored], target: int, snow: bool) -> list[Scored]:
    """The part of a shoe or outer pool the plan draws on, in the same order:
    a snow day's boots when there is one, then the warm enough pieces when
    there is one. Other slots, and a pool with neither, stay whole."""
    if slot not in COLD_STEPS:
        return ranked
    if slot == "shoes" and snow:
        ranked = [s for s in ranked if _is_boot(s.piece)] or ranked
    warm = [s for s in ranked if _warm_enough(slot, s.piece, target)]
    return warm or ranked


def too_cold(day: TripDay, warmth: Mapping[str, int | None]) -> tuple[str, ...]:
    """The slots, in `SLOT_ORDER`, where the piece worn is too cold for the
    day. `warmth` maps a worn slot to its piece's warmth; a piece with none,
    and a slot the day has no need of, never warns."""
    _, read = _day_inputs(day)
    slots = (*closet.layer_slots(read, False), *closet.CORE_SLOTS)
    goal = closet.targets(read, False)
    cold: list[str] = []
    for slot in closet.SLOT_ORDER:
        worn = warmth.get(slot)
        if (
            slot in COLD_STEPS
            and slot in slots
            and worn is not None
            and _short_of_warmth(slot, worn, goal[slot])
        ):
            cold.append(slot)
    return tuple(cold)


def _build_day(trip: TripDay, pieces: Sequence[Piece]) -> _Day:
    request, read = _day_inputs(trip)
    slots, _ = closet.day_slots(request, read, pieces)
    goal = closet.targets(read, False)
    ranked: dict[str, list[Scored]] = {}
    relaxed: dict[str, tuple[str, ...]] = {}
    for slot in slots:
        pool, steps = _slot_ranked(pieces, slot, trip, request, read, goal[slot])
        ranked[slot] = _fitting(slot, pool, goal[slot], read.snow)
        if steps:
            relaxed[slot] = steps
    return _Day(
        trip, request, read, tuple(slots), ranked, relaxed,
        {slot: goal[slot] for slot in slots},
    )  # fmt: skip


def day_pool(pieces: Sequence[Piece], trip: TripDay, slot: str) -> list[Scored]:
    """The ranked pool a swap may choose from for one day and slot: transient
    pieces dropped, home history wiped, strict for the cover slots and
    relaxed and widened as `plan_trip` does, but not narrowed to boots or warm
    pieces.
    Raises ValueError when the day has no such slot. Pure and deterministic."""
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


def _augment(
    worn: _Worn,
    pools: _Pools,
    cap: Mapping[str, int],
    starts: Sequence[int],
    full: str | None = None,
    fixed: frozenset[int] = frozenset(),
) -> bool:
    """One augmenting path of the day-to-piece matching: move one of the
    `starts` days on to another piece in its pool, shifting days that are not
    `fixed` along until a piece with a wear left takes one. `full` is the piece
    the starts are leaving. Ends on a piece already packed when it can, so the
    bag stays small. Changes `worn` and answers True, or False for no path."""
    count = Counter(worn.values())
    parent: dict[str, int] = {}  # piece -> the day that would move on to it
    queue = deque(starts)
    end: str | None = None
    unpacked: str | None = None
    while queue and end is None:
        day = queue.popleft()
        for pid in pools[day]:
            if pid == full or pid in parent:
                continue
            parent[pid] = day
            if count[pid] >= cap[pid]:
                queue.extend(j for j, p in worn.items() if p == pid and j not in fixed)
            elif count[pid]:
                end = pid
                break
            elif unpacked is None:
                unpacked = pid
    pid = end or unpacked
    if pid is None:
        return False
    while True:
        day = parent[pid]
        if day in starts:
            worn[day] = pid
            return True
        worn[day], pid = pid, worn[day]


def _match(pools: _Pools, limit: int) -> _Worn:
    """A piece for every day with a pool, at most `limit` days each wherever the
    pools allow it (a maximum matching, the days with the fewest choices first).
    A day left over takes the least worn piece of its pool."""
    cap = {pid: limit for pool in pools.values() for pid in pool}
    worn: _Worn = {}
    order = sorted(pools, key=lambda day: (len(pools[day]), day))
    for day in order:
        _augment(worn, pools, cap, [day])
    count = Counter(worn.values())
    for day in order:
        if day not in worn:
            worn[day] = min(pools[day], key=lambda pid: count[pid])  # ties: rank
            count[worn[day]] += 1
    return worn


def _rewear(
    worn: _Worn,
    pools: _Pools,
    cap: Mapping[str, int],
    day: int,
    pid: str,
    fixed: frozenset[int],
) -> _Worn | None:
    """`worn` with `pid` on `day`, moving a day that is not `fixed` off `pid`
    if that puts it over its cap; None when no day can move."""
    moved = {**worn, day: pid}
    others = [j for j, p in moved.items() if p == pid and j != day]
    if worn[day] == pid or len(others) < cap[pid]:
        return moved
    starts = [j for j in others if j not in fixed]
    if _augment(moved, pools, cap, starts, full=pid, fixed=fixed | {day}):
        return moved
    return None


def _arrange(worn: dict[str, _Worn], pools: dict[str, _Pools]) -> dict[str, _Worn]:
    """Rearrange mids and bottoms so the same pair is not worn on consecutive
    days. A depth-first search over the days that have both, keeping the fewest
    repeats it finds within `ARRANGE_BUDGET`; it starts from `worn`, tries each
    day's piece there first, and lets no piece pass its day limit, or, in a slot
    where `worn` already breaks it, that slot's highest count in `worn`."""
    slots = tuple(DAY_LIMITS)
    days = sorted(set.intersection(*(set(worn[slot]) for slot in slots)))
    both = set(days)
    highest = {
        slot: max([DAY_LIMITS[slot], *Counter(worn[slot].values()).values()])
        for slot in slots
    }
    cap = {
        slot: {pid: highest[slot] for pool in pools[slot].values() for pid in pool}
        for slot in slots
    }

    def repeats(state: dict[str, _Worn], day: int) -> bool:
        return day - 1 in both and all(
            state[slot][day] == state[slot][day - 1] for slot in slots
        )

    best = worn
    fewest = sum(repeats(worn, day) for day in days)
    budget = ARRANGE_BUDGET

    def search(step: int, state: dict[str, _Worn], found: int) -> None:
        nonlocal best, fewest, budget
        if step == len(days) * len(slots):
            best, fewest = state, found
            return
        index, position = divmod(step, len(slots))
        day, slot = days[index], slots[position]
        fixed = frozenset(days[:index])
        current = state[slot][day]
        packed = set(state[slot].values())
        for pid in sorted(
            pools[slot][day], key=lambda p: (p != current, p not in packed)
        ):
            if budget <= 0 or fewest == 0:
                return
            budget -= 1
            moved = _rewear(state[slot], pools[slot], cap[slot], day, pid, fixed)
            if moved is None:
                continue
            after = {**state, slot: moved}
            total = found + (position == len(slots) - 1 and repeats(after, day))
            if total < fewest:
                search(step + 1, after, total)

    if fewest:
        search(0, worn, 0)
    return best


def _limited(days: Sequence[_Day]) -> dict[str, _Worn]:
    """The mid and bottom worn each day, within their day limits."""
    pools = {
        slot: {
            i: [item.piece.id for item in day.ranked[slot]]
            for i, day in enumerate(days)
            if day.ranked.get(slot)
        }
        for slot in DAY_LIMITS
    }
    worn = {slot: _match(pools[slot], limit) for slot, limit in DAY_LIMITS.items()}
    return _arrange(worn, pools)


@dataclass(frozen=True)
class _TopDay:
    """One day's top pool in rank order, and which of it is suitable."""

    day: date
    pool: tuple[str, ...]
    suitable: frozenset[str]


def _top_day(day: _Day) -> _TopDay:
    today = day.trip.day
    pool = [item.piece for item in day.ranked.get("top", [])]
    suitable = frozenset(
        p.id
        for p in pool
        if p.graphic is not True
        and closet.in_season(p, today.month)
        and not closet.clearly_out_of_season(p, day.read)
    )
    return _TopDay(today, tuple(p.id for p in pool), suitable)


def _washed(last: date, today: date, laundry_every: int | None) -> bool:
    return laundry_every is not None and (today - last).days >= laundry_every


def _preferred(day: _TopDay, worn: _Wears, laundry_every: int | None) -> list[str]:
    """The day's pool, best first: suitable tops (washed, then not yet packed,
    then with a wear left, least recently worn), the unsuitable ones the same
    way, then those at the limit, suitable first, least recently worn."""
    order: list[str] = []
    spent: list[str] = []
    for group in (
        [p for p in day.pool if p in day.suitable],
        [p for p in day.pool if p not in day.suitable],
    ):
        washed, fresh, left, full = [], [], [], []
        for pid in group:
            if pid not in worn:
                fresh.append(pid)
            elif _washed(worn[pid][1], day.day, laundry_every):
                washed.append(pid)
            elif worn[pid][0] < TOP_WEAR_LIMIT:
                left.append(pid)
            else:
                full.append(pid)
        # stable sorts: rank breaks ties
        order += washed + fresh + sorted(left, key=lambda p: worn[p][1])
        spent += sorted(full, key=lambda p: worn[p][1])
    return order + spent


def _wear(
    day: _TopDay, worn: _Wears, pid: str, laundry_every: int | None
) -> tuple[_Wears, int]:
    """`worn` after `pid` is worn on `day`, and what that wear costs."""
    count, last = worn.get(pid, (0, day.day))
    count = 1 if _washed(last, day.day, laundry_every) else count + 1
    cost = _OVER_COST * (count > TOP_WEAR_LIMIT) + (pid not in day.suitable)
    return {**worn, pid: (count, day.day)}, cost


def _window_cost(
    days: Sequence[_TopDay], worn: _Wears, laundry_every: int | None
) -> int:
    """The least the days of one wash window can cost: a minimum cost matching
    of days to the wears each top has left, a day with none taking a wear over
    the limit. A top has `TOP_WEAR_LIMIT`, less the wears it carries in when
    every day of the window is too soon after its last for a wash."""
    cap: dict[str, int] = {}
    for pid in {p for d in days for p in d.pool}:
        count, last = worn.get(pid, (0, days[0].day))
        carried = not _washed(last, days[-1].day, laundry_every)
        cap[pid] = max(0, TOP_WEAR_LIMIT - (count if carried else 0))

    def wear_cost(index: int, pid: str) -> int:
        return int(pid not in days[index].suitable)

    def over_cost(index: int) -> int:
        return _OVER_COST + min(wear_cost(index, p) for p in days[index].pool)

    taken: dict[int, str] = {}  # day index -> the top whose free wear it holds
    total = 0
    for new in range(len(days)):
        # the cheapest path from the new day to a free wear or to going over
        dist = {p: wear_cost(new, p) for p in days[new].pool}
        parent = dict.fromkeys(dist, new)
        best, end, dropped = over_cost(new), None, None
        queue = deque(dist)
        while queue and best:
            pid = queue.popleft()
            if sum(p == pid for p in taken.values()) < cap[pid]:
                if dist[pid] < best:
                    best, end, dropped = dist[pid], pid, None
                continue
            for index, held in taken.items():
                if held != pid:
                    continue
                base = dist[pid] - wear_cost(index, pid)
                if base + over_cost(index) < best:
                    best, end, dropped = base + over_cost(index), pid, index
                for other in days[index].pool:
                    cost = base + wear_cost(index, other)
                    if other != pid and cost < dist.get(other, best):
                        dist[other], parent[other] = cost, index
                        queue.append(other)
        total += best
        if end is None:
            continue
        if dropped is not None:
            del taken[dropped]
        while True:
            index = parent[end]
            left = taken.get(index)
            taken[index] = end
            if index == new or left is None:
                break
            end = left
    return total


def _least_cost(
    days: Sequence[_TopDay], worn: _Wears, laundry_every: int | None
) -> int:
    """A lower bound on what `days` cost after `worn`, exact without laundry:
    each run of days inside one wash interval is matched on its own."""
    total = start = 0
    while start < len(days):
        end = start + 1
        while end < len(days) and not _washed(
            days[start].day, days[end].day, laundry_every
        ):
            end += 1
        total += _window_cost(days[start:end], worn, laundry_every)
        start = end
    return total


def _search_tops(
    days: Sequence[_TopDay],
    laundry_every: int | None,
    ceiling: int,
    floor: int,
) -> list[str] | None:
    """The first plan in preference order costing at most `ceiling`, then any
    cheaper one after it until `floor` or `TOP_SEARCH_BUDGET`; None when none
    was found."""
    best: list[str] | None = None
    budget = TOP_SEARCH_BUDGET
    seen: dict[tuple[int, frozenset[tuple[str, int, date | None]]], int] = {}
    chosen: list[str] = []

    def search(step: int, worn: _Wears, spent: int) -> None:
        nonlocal best, budget, ceiling
        if step == len(days):
            best = list(chosen)
            ceiling = spent - 1
            return
        day = days[step]
        for pid in _preferred(day, worn, laundry_every):
            if budget <= 0 or ceiling < floor:
                return
            after, cost = _wear(day, worn, pid, laundry_every)
            total = spent + cost
            if total > ceiling:
                continue
            rest = days[step + 1 :]
            # what still matters to the days left: the tops not washed by then
            state = frozenset(
                (p, min(count, TOP_WEAR_LIMIT), last if laundry_every else None)
                for p, (count, last) in after.items()
                if rest and not _washed(last, rest[0].day, laundry_every)
            )
            if seen.get((step, state), total + 1) <= total:
                continue
            seen[step, state] = total
            budget -= 1
            if total + _least_cost(rest, after, laundry_every) > ceiling:
                continue
            chosen.append(pid)
            search(step + 1, after, total)
            chosen.pop()

    search(0, {}, 0)
    return best


def _cost(
    days: Sequence[_TopDay], plan: Sequence[str], laundry_every: int | None
) -> int:
    """What a top plan costs: see `_wear`."""
    worn: _Wears = {}
    total = 0
    for day, pid in zip(days, plan, strict=True):
        worn, cost = _wear(day, worn, pid, laundry_every)
        total += cost
    return total


def _best_tops(days: Sequence[_TopDay], laundry_every: int | None) -> list[str]:
    """The cheapest top plan found, the first in preference order among equals."""
    # day by day first: it is the answer whenever nothing could cost less
    plan: list[str] = []
    worn: _Wears = {}
    for day in days:
        plan.append(_preferred(day, worn, laundry_every)[0])
        worn, _ = _wear(day, worn, plan[-1], laundry_every)
    spent = _cost(days, plan, laundry_every)
    floor = _least_cost(days, {}, laundry_every) if spent else 0
    if spent == floor:
        return plan
    better = _search_tops(days, laundry_every, floor, floor) or _search_tops(
        days, laundry_every, spent - 1, floor
    )
    plan = better or plan
    if laundry_every is None or _cost(days, plan, laundry_every) == floor:
        return plan
    # A plan made for no wash still holds with one, and that search is exact:
    # it covers an early choice too far back for the bounded search to reach.
    unwashed = _best_tops(days, None)
    cost = _cost(days, unwashed, laundry_every)
    if cost >= _cost(days, plan, laundry_every):
        return plan
    return _search_tops(days, laundry_every, cost, floor) or unwashed


def _varied_tops(
    days: Sequence[_Day], laundry_every: int | None
) -> dict[int, Piece | None]:
    """The top worn each day, by day index; None where no top fits. Over the
    whole trip: the fewest wears past `TOP_WEAR_LIMIT`, then the fewest of an
    unsuitable top (graphic, or out of season for the day), and among equal
    plans the first in day-by-day preference order (`_preferred`). Exact when no
    wash falls inside the trip; with washes the search is bounded by
    `TOP_SEARCH_BUDGET` and keeps the best plan it finds."""
    pieces = {s.piece.id: s.piece for d in days for s in d.ranked.get("top", [])}
    dressed = [i for i, d in enumerate(days) if d.ranked.get("top")]
    plan = _best_tops([_top_day(days[i]) for i in dressed], laundry_every)
    chosen: dict[int, Piece | None] = dict.fromkeys(range(len(days)))
    chosen.update({i: pieces[pid] for i, pid in zip(dressed, plan, strict=True)})
    return chosen


def missed_limits(
    worn: Mapping[str, Sequence[Sequence[date]]], laundry_every: int | None
) -> list[tuple[str, int]]:
    """The limits a plan breaks, as `(slot, limit)` in the order mid, top,
    bottom. `worn` maps a slot to one list per piece of the days it is worn;
    other slots are ignored. A mid or bottom is counted over the whole trip; a
    top's count starts again when `laundry_every` or more days have passed since
    its previous wear."""

    def most_wears(days: Sequence[date]) -> int:
        count = most = 0
        previous: date | None = None
        for day in sorted(days):
            washed = (
                laundry_every is not None
                and previous is not None
                and (day - previous).days >= laundry_every
            )
            count = 1 if washed else count + 1
            most = max(most, count)
            previous = day
        return most

    missed: list[tuple[str, int]] = []
    for slot, limit in (
        ("mid", MID_DAY_LIMIT),
        ("top", TOP_WEAR_LIMIT),
        ("bottom", BOTTOM_DAY_LIMIT),
    ):
        count = most_wears if slot == "top" else len
        if any(count(days) > limit for days in worn.get(slot, ())):
            missed.append((slot, limit))
    return missed


def plan_trip(
    pieces: Sequence[Piece],
    days: Sequence[TripDay],
    laundry_every: int | None = None,
    pack_light: bool = False,
) -> TripPlan:
    """Plan a trip: the capsule of pieces that dresses every day, and each
    day's outfit from it. Pieces are made neutral (no last worn, no wears,
    not in the hamper) and transient ones dropped; days are taken in date
    order. Each day's pools are strict for the cover slots, relaxed one step
    at a time only when a slot's strict pool is empty, and only until it holds
    a piece (`DayPlan.relaxed`); tops relax to `closet.domain.MIN_POOL`. Shoe
    and outer pools with no warm enough piece (or, on a snow day, no boot) are
    widened the same way for one. A
    snow day's shoe pool is then narrowed to boots, and shoe and outer pools to
    warm enough pieces, each only when the pool holds one.

    Shoes and outer layers are chosen by greedy set cover and may repeat every
    day. Mids and bottoms are matched to days within their day limits, then
    arranged so a pair does not repeat on consecutive days; tops follow
    `_varied_tops`, where `laundry_every` washes a top that many days after it
    was last worn. With `pack_light`, mids and bottoms are set cover too, and a
    top is reused only once it is washed or no unworn one is left.

    A day a slot cannot fill is a named gap. Pure and deterministic: it writes
    nothing."""
    if laundry_every is not None and laundry_every < 1:
        raise ValueError("laundry_every must be at least 1 (or None)")
    neutral = [_neutral(p) for p in pieces if not p.transient]
    built = [_build_day(t, neutral) for t in sorted(days, key=lambda t: t.day)]
    by_id = {p.id: p for p in neutral}

    # The slots that name one piece per day; the others are set covers.
    tops = (_tops if pack_light else _varied_tops)(built, laundry_every)
    worn: dict[str, _Worn] = {} if pack_light else _limited(built)
    worn["top"] = {i: piece.id for i, piece in tops.items() if piece is not None}

    covers = {slot: _cover(slot, built) for slot in COVER_SLOTS if slot not in worn}
    for slot, by_day in worn.items():
        piece_days: dict[str, list[date]] = {}
        for i in sorted(by_day):
            piece_days.setdefault(by_day[i], []).append(built[i].trip.day)
        covers[slot] = [
            CapsuleItem(slot, by_id[pid], tuple(d)) for pid, d in piece_days.items()
        ]

    capsule = tuple(item for slot in closet.SLOT_ORDER for item in covers.get(slot, []))
    packed = {slot: {item.piece.id for item in covers[slot]} for slot in covers}

    plans: list[DayPlan] = []
    for i, day in enumerate(built):
        by_slot: dict[str, list[Scored]] = {}
        gaps: list[str] = []
        for slot in day.slots:
            wanted = {worn[slot].get(i)} if slot in worn else packed.get(slot, set())
            by_slot[slot] = [s for s in day.ranked[slot] if s.piece.id in wanted]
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
