"""closet/trip.py: the pure capsule solver for trip packing (#845)."""

import itertools
import random
import time
from collections import Counter
from collections.abc import Sequence
from datetime import date, timedelta

import pytest

from closet import domain as closet
from closet import trip as closet_trip
from closet.domain import Piece
from closet.trip import TripDay, missed_limits, plan_trip

START = date(2026, 6, 1)  # a Monday, in the middle of summer


def piece(id: str, category: str, **kw) -> Piece:
    kw.setdefault("name", f"{category} {id}")
    kw.setdefault("warmth", 3)
    kw.setdefault("formality", 3)
    return Piece(id=id, category=category, **kw)


def trip(
    count: int, occasion: str = "office", low: int = 65, high: int = 75
) -> list[TripDay]:
    return [
        TripDay(START + timedelta(days=i), occasion, low, high) for i in range(count)
    ]


def closet_of(tops: int = 12, bottoms: int = 1, shoes: int = 1) -> list[Piece]:
    return (
        [piece(f"t{i}", "top", name=f"Test tee {i:02d}") for i in range(tops)]
        + [piece(f"b{i}", "bottom", name=f"Navy chinos {i}") for i in range(bottoms)]
        + [piece(f"s{i}", "shoes", name=f"Test boots {i}") for i in range(shoes)]
    )


def worn(plan, day: date) -> dict[str, str]:
    day_plan = next(d for d in plan.days if d.day == day)
    assert day_plan.outfit is not None
    return {slot: p.id for slot, p in day_plan.outfit.pieces}


def capsule_ids(plan, slot: str) -> list[str]:
    return [i.piece.id for i in plan.capsule if i.slot == slot]


# --- coverage and set cover -------------------------------------------------


def test_two_bottoms_that_fit_every_day_pack_one():
    pieces = closet_of(bottoms=2)
    plan = plan_trip(pieces, trip(5), pack_light=True)
    assert len(capsule_ids(plan, "bottom")) == 1
    chosen = capsule_ids(plan, "bottom")[0]
    assert all(worn(plan, d.day)["bottom"] == chosen for d in plan.days)
    item = next(i for i in plan.capsule if i.slot == "bottom")
    assert item.days == tuple(d.day for d in trip(5))
    assert plan.gaps == ()


def test_one_piece_covering_every_day_beats_two_partial_ones():
    # A fits days 1-3 and B days 3-5 (formality bands), C fits all five.
    days = [
        TripDay(START + timedelta(days=i), occ, 65, 75)
        for i, occ in enumerate(["wfh", "wfh", "office", "event", "event"])
    ]
    pieces = [
        *closet_of(bottoms=0),
        piece("A", "bottom", name="Test shorts", formality=1),
        piece("B", "bottom", name="Test slacks", formality=5),
        piece("C", "bottom", name="Navy chinos", formality=3),
    ]
    plan = plan_trip(pieces, days, pack_light=True)
    assert capsule_ids(plan, "bottom") == ["C"]
    item = next(i for i in plan.capsule if i.slot == "bottom")
    assert len(item.days) == 5


def test_set_cover_takes_the_largest_first_then_the_rest():
    # Three strict fits per band, so nothing relaxes and the bands stay
    # disjoint: P* fit the three office days, Q* the two event days.
    days = trip(3, "office") + [
        TripDay(START + timedelta(days=3 + i), "event", 65, 75) for i in range(2)
    ]
    office = [
        piece(f"P{i}", "bottom", name=f"Office {i}", formality=2) for i in range(3)
    ]
    event = [piece(f"Q{i}", "bottom", name=f"Event {i}", formality=5) for i in range(3)]
    pieces = [*closet_of(bottoms=0), *office, *event]
    plan = plan_trip(pieces, days, pack_light=True)
    assert plan.gaps == ()
    assert [(i.piece.id, i.days) for i in plan.capsule if i.slot == "bottom"] == [
        ("P0", tuple(d.day for d in days[:3])),
        ("Q0", tuple(d.day for d in days[3:])),
    ]


def test_a_tagged_piece_goes_first_on_a_tie():
    # Strict pools hold tagged pieces only, so the two meet in the cover only
    # across days (#1143): the weekend day fits the tagged piece, the event day
    # has no strict fit and relaxes (to the untagged piece). Each covers one
    # day; the untagged one sorts first by name, so tagged-first is what puts
    # the tagged piece first.
    days = [
        TripDay(START, "weekend", 65, 75),
        TripDay(START + timedelta(days=1), "event", 65, 75),
    ]
    pieces = [
        *closet_of(bottoms=0),
        piece("u", "bottom", name="Aaa filler", warmth=None, formality=None),
        piece("t", "bottom", name="Zzz tagged", formality=1),
    ]
    plan = plan_trip(pieces, days)
    assert plan.days[1].relaxed["bottom"] == ("untagged",)
    assert capsule_ids(plan, "bottom") == ["t", "u"]


@pytest.mark.parametrize("bad", [0, -1])
def test_laundry_every_below_one_is_rejected(bad):
    with pytest.raises(ValueError):
        plan_trip(closet_of(), trip(3), laundry_every=bad)


def test_a_tie_goes_to_the_better_score_then_the_name():
    base = closet_of(bottoms=0)
    # same coverage; the warmth-3 piece scores higher than the warmth-1 one
    pieces = [
        *base,
        piece("z", "bottom", name="Aaa linen", warmth=2),
        piece("y", "bottom", name="Bbb wool", warmth=2),
        piece("x", "bottom", name="Ccc thin", warmth=5),
    ]
    plan = plan_trip(pieces, trip(3), pack_light=True)
    assert capsule_ids(plan, "bottom") == ["z"]  # equal score: the name wins
    pieces = [
        *base,
        piece("z", "bottom", name="Aaa thin", warmth=5),
        piece("y", "bottom", name="Bbb mid", warmth=2),
        piece("x", "bottom", name="Ccc mid", warmth=2),
    ]
    plan = plan_trip(pieces, trip(3), pack_light=True)
    assert capsule_ids(plan, "bottom") == ["y"]  # the score beats the name


# --- determinism ------------------------------------------------------------


@pytest.mark.parametrize("pack_light", [False, True])
def test_shuffled_pieces_give_an_equal_plan(pack_light):
    pieces = closet_of(tops=8, bottoms=4, shoes=3)
    days = [*trip(6), TripDay(START + timedelta(days=6), "weekend", 40, 55)]
    expected = plan_trip(pieces, days, laundry_every=3, pack_light=pack_light)
    rng = random.Random(7)
    for _ in range(5):
        shuffled = pieces[:]
        rng.shuffle(shuffled)
        got = plan_trip(
            shuffled, list(reversed(days)), laundry_every=3, pack_light=pack_light
        )
        assert got == expected


# --- tops and laundry -------------------------------------------------------


def test_laundry_every_four_packs_four_tops_over_ten_days():
    plan = plan_trip(closet_of(tops=12), trip(10), laundry_every=4)
    tops = capsule_ids(plan, "top")
    assert len(tops) == 4
    day1, day5 = START, START + timedelta(days=4)
    assert worn(plan, day5)["top"] == worn(plan, day1)["top"]
    assert plan.gaps == ()


def test_without_laundry_every_day_gets_its_own_top():
    plan = plan_trip(closet_of(tops=12), trip(10))
    assert len(capsule_ids(plan, "top")) == 10
    assert len({worn(plan, d.day)["top"] for d in plan.days}) == 10


def test_a_short_closet_repeats_tops_with_no_gap():
    plan = plan_trip(closet_of(tops=3), trip(10))
    assert len(capsule_ids(plan, "top")) == 3
    assert plan.gaps == ()
    assert all(d.outfit is not None for d in plan.days)
    top_days = [i.days for i in plan.capsule if i.slot == "top"]
    assert sum(len(d) for d in top_days) == 10


# --- layers -----------------------------------------------------------------


def test_a_cold_day_packs_outer_and_mid_and_a_warm_day_neither():
    pieces = [
        *closet_of(),
        piece("o", "outer", name="Test parka", warmth=5),
        piece("m", "mid", name="Test fleece", warmth=3),
    ]
    cold = plan_trip(pieces, trip(2, low=30, high=40))
    assert capsule_ids(cold, "outer") == ["o"]
    assert capsule_ids(cold, "mid") == ["m"]
    warm = plan_trip(pieces, trip(2, low=65, high=75))
    assert capsule_ids(warm, "outer") == []
    assert capsule_ids(warm, "mid") == []
    assert "outer" not in worn(warm, START)


def test_a_mixed_trip_packs_one_outer_covering_only_the_cold_days():
    pieces = [
        *closet_of(),
        piece("o", "outer", name="Test parka", warmth=5),
        piece("m", "mid", name="Test fleece", warmth=3),
    ]
    days = [
        TripDay(START, "office", 30, 40),
        TripDay(START + timedelta(days=1), "office", 65, 75),
        TripDay(START + timedelta(days=2), "office", 32, 42),
    ]
    plan = plan_trip(pieces, days)
    outers = [i for i in plan.capsule if i.slot == "outer"]
    assert len(outers) == 1
    assert outers[0].days == (START, START + timedelta(days=2))
    assert "outer" not in worn(plan, START + timedelta(days=1))


# --- gaps -------------------------------------------------------------------


def test_a_day_no_shoes_fit_is_a_named_gap_and_the_rest_still_plan():
    pieces = [*closet_of(shoes=0), piece("s", "shoes", name="Test slides", formality=1)]
    days = [*trip(2), TripDay(START + timedelta(days=2), "event", 65, 75)]
    plan = plan_trip(pieces, days)
    assert plan.gaps == ((START + timedelta(days=2), "shoes"),)
    assert worn(plan, START)["shoes"] == "s"
    event = plan.days[2]
    assert event.gaps == ("shoes",)
    assert event.outfit is not None  # the other slots still dress it
    assert "shoes" not in dict(event.outfit.pieces)


def test_nothing_wearable_gives_no_outfit_and_every_gap():
    plan = plan_trip([], trip(1))
    assert plan.days[0].outfit is None
    assert set(plan.days[0].gaps) == {"top", "bottom", "shoes"}
    assert plan.capsule == ()


# --- home history ignored (D4) ----------------------------------------------


def test_home_history_does_not_change_the_choice():
    plain = closet_of(bottoms=2)
    worn_hard = [
        piece(
            p.id,
            p.category,
            name=p.name,
            last_worn=START - timedelta(days=1),
            wears_30=12,
        )
        if p.id in ("b0", "t0", "s0")
        else p
        for p in plain
    ]
    assert plan_trip(worn_hard, trip(5)) == plan_trip(plain, trip(5))


def test_a_piece_in_the_hamper_is_packable():
    pieces = [
        piece("b0", "bottom", name="Navy chinos", in_hamper=True),
        piece("s0", "shoes", name="Test boots", in_hamper=True),
        piece("t0", "top", name="Test tee", in_hamper=True),
    ]
    plan = plan_trip(pieces, trip(1))
    assert plan.gaps == ()
    assert worn(plan, START) == {"top": "t0", "bottom": "b0", "shoes": "s0"}


def test_a_transient_piece_is_never_packed():
    pieces = [
        *closet_of(tops=1),
        piece("tr", "bottom", name="Photo pants", transient=True, warmth=3),
    ]
    plan = plan_trip(pieces, trip(2))
    assert all(i.piece.id != "tr" for i in plan.capsule)
    assert capsule_ids(plan, "bottom") == ["b0"]


# --- rank parity ------------------------------------------------------------


def test_a_pool_ranks_as_candidates_ranks_it():
    pieces = [
        piece("t1", "top", name="Zed tee", warmth=3),
        piece("t2", "top", name="Amy tee", warmth=2),
        piece("t3", "top", name="Bob tee", warmth=4, formality=2),
        piece("t4", "top", name="Untagged tee", warmth=None, formality=None),
        piece("t5", "top", name="Cal tee", warmth=3),
        *closet_of(tops=0),
    ]
    day = TripDay(START, "office", 55, 72)
    request = closet.Request(
        day.day, day.occasion, repeat_top_days=0, repeat_outfit_weeks=0
    )
    read = closet.WeatherRead(55, 72, wet=False, snow=False, forecast=False, typed=True)
    expected = closet.candidates(pieces, request, read).by_slot
    for slot in expected:
        pool, _ = closet.slot_pool(pieces, slot, request, read)
        ranked = closet_trip.rank_pool(
            pool, closet.targets(read, False)[slot], day.occasion, day.day, False
        )
        got = [s.piece.id for s in ranked][: closet.CANDIDATES_PER_SLOT]
        assert got == [s.piece.id for s in expected[slot]]
        assert [s.score for s in ranked][: closet.CANDIDATES_PER_SLOT] == [
            s.score for s in expected[slot]
        ]


def test_the_plan_reads_each_day_as_typed_and_records_relaxation():
    plan = plan_trip(closet_of(), trip(1, low=40, high=50))
    read = plan.days[0].read
    assert (read.low, read.high, read.typed, read.wet, read.snow) == (
        40,
        50,
        True,
        False,
        False,
    )
    assert plan.days[0].gaps == ("outer",)  # no outer piece in this closet


def test_a_relaxed_slot_is_recorded_on_the_day():
    pieces = [
        *closet_of(bottoms=0),
        piece("b", "bottom", name="Navy chinos", formality=2),
    ]
    plan = plan_trip(pieces, trip(1, "event"))
    assert plan.days[0].relaxed["bottom"] == ("formality",)
    assert worn(plan, START)["bottom"] == "b"


def test_an_event_day_packs_the_formal_pair_not_a_relaxed_casual_one():
    # #1143: relaxing a short pool to three pieces let the casual pair into
    # the event day's pool; it then won the cover and the formal pair was
    # never packed. Bands: weekend 1-3, event 3-5, so 2 and 4 each fit one.
    days = [
        TripDay(START, "event", 65, 75),
        *(TripDay(START + timedelta(days=i), "weekend", 65, 75) for i in (1, 2, 3)),
    ]
    pieces = [
        *closet_of(shoes=0),
        piece("casual", "shoes", name="Casual sneakers", formality=2),
        piece("formal", "shoes", name="Formal oxfords", formality=4),
    ]
    plan = plan_trip(pieces, days)
    assert sorted(capsule_ids(plan, "shoes")) == ["casual", "formal"]
    assert worn(plan, START)["shoes"] == "formal"
    assert "shoes" not in plan.days[0].relaxed
    for d in days[1:]:
        assert worn(plan, d.day)["shoes"] == "casual"
    spans = {i.piece.id: len(i.days) for i in plan.capsule if i.slot == "shoes"}
    assert spans == {"formal": 1, "casual": 3}


def test_an_empty_strict_pool_relaxes_only_to_the_first_piece():
    # No tagged bottom fits an event strictly; the formality step adds one, and
    # the solver stops there rather than lifting `untagged` to reach three.
    pieces = [
        *closet_of(bottoms=0),
        piece("b2", "bottom", name="Navy chinos", formality=2),
        piece("u", "bottom", name="Aaa untagged", warmth=None, formality=None),
    ]
    plan = plan_trip(pieces, trip(1, "event"))
    day = plan.days[0]
    assert day.relaxed["bottom"] == ("formality",)
    assert worn(plan, START)["bottom"] == "b2"
    assert capsule_ids(plan, "bottom") == ["b2"]


def test_a_top_slot_still_relaxes_to_three_pieces():
    # tops are one per distinct piece per day, so their pool keeps MIN_POOL
    pieces = [
        piece("t1", "top", name="Formal shirt", formality=3),
        piece("t2", "top", name="Tee two", formality=2),
        piece("t3", "top", name="Tee three", formality=2),
        piece("b", "bottom", name="Navy chinos", formality=4),
        piece("s", "shoes", name="Test boots", formality=4),
    ]
    plan = plan_trip(pieces, trip(1, "event"))
    assert plan.days[0].relaxed["top"] == ("formality",)


def test_planning_does_not_mutate_its_inputs():
    pieces = closet_of(bottoms=2)
    before = list(pieces)
    plan_trip(pieces, trip(3))
    assert pieces == before


# --- day_pool ---------------------------------------------------------------


def _pool_closet() -> list[Piece]:
    return [
        *closet_of(tops=5, bottoms=2, shoes=2),
        piece("o", "outer", name="Test parka", warmth=5),
        piece("m", "mid", name="Test fleece", warmth=3),
        piece("tr", "top", name="Photo tee", transient=True),
    ]


def _plan_pool(pieces: list[Piece], day: TripDay, slot: str):
    neutral = [closet_trip._neutral(p) for p in pieces if not p.transient]
    return closet_trip._build_day(day, neutral).ranked[slot]


@pytest.mark.parametrize("slot", ["top", "bottom", "shoes", "mid", "outer"])
def test_day_pool_matches_the_pool_plan_trip_ranks(slot):
    day = TripDay(START, "office", 30, 40)
    pieces = _pool_closet()
    got = closet_trip.day_pool(pieces, day, slot)
    assert got == _plan_pool(pieces, day, slot)
    assert got


def test_day_pool_is_deterministic_and_order_independent():
    day = TripDay(START, "office", 65, 75)
    pieces = _pool_closet()
    first = closet_trip.day_pool(pieces, day, "top")
    shuffled = pieces[:]
    random.Random(7).shuffle(shuffled)
    assert closet_trip.day_pool(pieces, day, "top") == first
    assert closet_trip.day_pool(shuffled, day, "top") == first


def test_day_pool_excludes_transient_pieces():
    day = TripDay(START, "office", 65, 75)
    ids = [s.piece.id for s in closet_trip.day_pool(_pool_closet(), day, "top")]
    assert "tr" not in ids
    assert ids


def test_day_pool_rejects_a_slot_the_day_lacks():
    day = TripDay(START, "office", 90, 100)
    with pytest.raises(ValueError):
        closet_trip.day_pool(_pool_closet(), day, "outer")
    with pytest.raises(ValueError):
        closet_trip.day_pool(_pool_closet(), day, "hat")


def test_day_pool_ignores_home_history():
    day = TripDay(START, "office", 65, 75)
    plain = _pool_closet()
    hard = [
        piece(
            p.id,
            p.category,
            name=p.name,
            warmth=p.warmth,
            formality=p.formality,
            last_worn=START - timedelta(days=1),
            wears_30=12,
            in_hamper=True,
        )
        if p.id in ("b0", "t0", "s0")
        else p
        for p in plain
    ]
    for slot in ("top", "bottom", "shoes"):
        assert closet_trip.day_pool(hard, day, slot) == closet_trip.day_pool(
            plain, day, slot
        )


# --- variety (#1290) --------------------------------------------------------


def cold_trip(count: int) -> list[TripDay]:
    return trip(count, low=30, high=40)


def layered(tops: int = 12, bottoms: int = 3, mids: int = 3) -> list[Piece]:
    return [
        *closet_of(tops=tops, bottoms=bottoms),
        *(piece(f"m{i}", "mid", name=f"Test fleece {i}") for i in range(mids)),
        piece("o", "outer", name="Test parka", warmth=5),
    ]


def outfits(plan) -> list[dict[str, str]]:
    return [worn(plan, d.day) for d in plan.days]


def missed(plan, laundry_every: int | None = None) -> list[tuple[str, int]]:
    by_slot: dict[str, dict[str, list[date]]] = {}
    for day in plan.days:
        for slot, p in day.outfit.pieces if day.outfit else []:
            by_slot.setdefault(slot, {}).setdefault(p.id, []).append(day.day)
    return missed_limits(
        {slot: list(v.values()) for slot, v in by_slot.items()}, laundry_every
    )


def pairs(plan) -> list[tuple[str | None, str | None]]:
    return [(o.get("mid"), o.get("bottom")) for o in outfits(plan)]


def repeated_pairs(plan) -> int:
    return sum(a == b and None not in a for a, b in itertools.pairwise(pairs(plan)))


def test_the_limits_are_two():
    assert closet_trip.MID_DAY_LIMIT == 2
    assert closet_trip.BOTTOM_DAY_LIMIT == 2
    assert closet_trip.TOP_WEAR_LIMIT == 2


def test_five_cold_days_wear_no_mid_or_bottom_more_than_twice():
    plan = plan_trip(layered(), cold_trip(5))
    for slot in ("mid", "bottom"):
        counts = Counter(o[slot] for o in outfits(plan))
        assert max(counts.values()) <= 2
        assert len(capsule_ids(plan, slot)) == 3
    assert repeated_pairs(plan) == 0
    assert plan.gaps == ()
    assert missed(plan) == []


def test_capsule_days_are_the_days_a_piece_is_worn():
    plan = plan_trip(layered(), cold_trip(5))
    for item in plan.capsule:
        assert item.days == tuple(
            d.day for d in plan.days if worn(plan, d.day)[item.slot] == item.piece.id
        )


def test_pack_light_wears_one_bottom_and_mid_all_trip():
    plan = plan_trip(layered(), cold_trip(5), pack_light=True)
    assert len(capsule_ids(plan, "mid")) == 1
    assert len(capsule_ids(plan, "bottom")) == 1


def test_matching_meets_the_limit_where_day_order_would_break_it():
    # "A" fits every day and ranks first at the weekend; only it fits an event.
    days = [
        TripDay(START + timedelta(days=i), occasion, 65, 75)
        for i, occasion in enumerate(["weekend", "weekend", "event", "event"])
    ]
    pieces = [
        *closet_of(bottoms=0),
        piece("A", "bottom", name="Aaa chinos", formality=3),
        piece("W", "bottom", name="Test joggers", formality=1),
    ]
    plan = plan_trip(pieces, days)
    assert [o["bottom"] for o in outfits(plan)] == ["W", "W", "A", "A"]
    assert missed(plan) == []


def test_too_few_pieces_still_dress_every_day_and_report_the_limit():
    plan = plan_trip(layered(bottoms=1, mids=1), cold_trip(5))
    assert plan.gaps == ()
    assert all(d.outfit is not None for d in plan.days)
    assert missed(plan) == [("mid", 2), ("bottom", 2)]


def test_one_bottom_still_alternates_two_mids():
    plan = plan_trip(layered(bottoms=1, mids=2), cold_trip(5))
    assert repeated_pairs(plan) == 0
    assert plan.gaps == ()
    assert missed(plan) == [("mid", 2), ("bottom", 2)]


def test_outer_and_shoes_repeat_every_day():
    plan = plan_trip(layered(), cold_trip(5))
    assert {o["outer"] for o in outfits(plan)} == {"o"}
    assert {o["shoes"] for o in outfits(plan)} == {"s0"}


def tees_and(last: Piece) -> list[Piece]:
    return [*closet_of(tops=2, bottoms=4), last]


UNSUITABLE = [
    piece("x", "top", name="Aaa print", graphic=True),
    piece("x", "top", name="Aaa flannel", seasons=(12, 1)),
]


@pytest.mark.parametrize("last", UNSUITABLE, ids=["graphic", "out of season"])
@pytest.mark.parametrize("occasion", ["office", "weekend"])
def test_an_unsuitable_top_waits_until_no_suitable_one_can_be_worn(last, occasion):
    plan = plan_trip(tees_and(last), trip(5, occasion))
    assert [o["top"] for o in outfits(plan)] == ["t0", "t1", "t0", "t1", "x"]
    assert missed(plan) == []


@pytest.mark.parametrize("last", UNSUITABLE, ids=["graphic", "out of season"])
def test_an_unsuitable_top_with_laundry(last):
    washed_in_time = plan_trip(tees_and(last), trip(8), laundry_every=2)
    assert "x" not in capsule_ids(washed_in_time, "top")
    assert missed(washed_in_time, 2) == []
    too_slow = plan_trip(tees_and(last), trip(5), laundry_every=4)
    assert [o["top"] for o in outfits(too_slow)] == ["t0", "t1", "t0", "t1", "x"]


def test_when_every_top_is_at_its_limit_a_suitable_one_goes_first():
    plan = plan_trip(tees_and(UNSUITABLE[0]), trip(8))
    assert [o["top"] for o in outfits(plan)][4:] == ["x", "x", "t0", "t1"]
    assert missed(plan) == [("top", 2)]


def test_daily_laundry_rewears_one_top():
    plan = plan_trip(tees_and(UNSUITABLE[0]), trip(5), laundry_every=1)
    assert capsule_ids(plan, "top") == ["t0"]
    assert missed(plan, 1) == []


def test_missed_limits_counts_days_and_top_wears_since_the_wash():
    days = [START + timedelta(days=i) for i in range(8)]
    worn_days = {
        "bottom": [days[:3]],
        "top": [[days[6], days[0], days[1]]],
        "mid": [days[:2], days[2:5]],
        "shoes": [days],
    }
    assert missed_limits(worn_days, None) == [("mid", 2), ("top", 2), ("bottom", 2)]
    # the seventh day is five after the second: washed, so the count starts again
    assert missed_limits(worn_days, 5) == [("mid", 2), ("bottom", 2)]
    assert missed_limits(worn_days, 6) == [("mid", 2), ("top", 2), ("bottom", 2)]
    assert missed_limits({}, None) == []


def test_missed_limits_does_not_reset_the_day_limit_at_a_wash():
    days = [START + timedelta(days=i * 3) for i in range(3)]
    assert missed_limits({"bottom": [days]}, 1) == [("bottom", 2)]


def _within_limit(pools: list[list[str | None]]) -> list[tuple[str | None, ...]]:
    return [
        choice
        for choice in itertools.product(*pools)
        if max(Counter(filter(None, choice)).values(), default=0) <= 2
    ]


def _random_case(seed: int) -> tuple[list[Piece], list[TripDay]]:
    rng = random.Random(seed)
    pieces = closet_of(tops=6, bottoms=0)
    for slot, prefix in (("bottom", "b"), ("mid", "m")):
        for i in range(rng.randint(1, 4)):
            pieces.append(piece(f"{prefix}{i}", slot, formality=rng.randint(1, 5)))
    days = [
        TripDay(
            START + timedelta(days=i),
            rng.choice(["weekend", "office", "event"]),
            *rng.choice([(30, 40), (30, 40), (30, 40), (75, 85)]),
        )
        for i in range(rng.randint(2, 5))
    ]
    return pieces, days


def _pool_ids(pieces: list[Piece], day: TripDay, slot: str) -> list[str | None]:
    try:
        return [s.piece.id for s in closet_trip.day_pool(pieces, day, slot)] or [None]
    except ValueError:  # a warm day has no mid slot
        return [None]


def test_the_plan_meets_whatever_the_pools_allow():
    met = paired = 0
    for seed in range(400):
        pieces, days = _random_case(seed)
        plan = plan_trip(pieces, days)
        valid = {
            slot: _within_limit([_pool_ids(pieces, d, slot) for d in days])
            for slot in ("mid", "bottom")
        }
        for slot, choices in valid.items():
            if choices:
                met += 1
                counts = Counter(o[slot] for o in outfits(plan) if slot in o)
                assert max(counts.values(), default=0) <= 2, (seed, slot)
        if any(
            not any(
                a == b and None not in a
                for a, b in itertools.pairwise(zip(mids, bottoms, strict=True))
            )
            for mids in valid["mid"]
            for bottoms in valid["bottom"]
        ):
            paired += 1
            assert repeated_pairs(plan) == 0, (seed, pairs(plan))
    assert met > 200 and paired > 100  # the cases are not vacuous


def _big_closet(mids: int, bottoms: int) -> list[Piece]:
    return [
        *layered(tops=16, bottoms=bottoms, mids=mids),
        *(piece(f"sx{i}", "shoes", name=f"Spare boots {i}") for i in range(15)),
        *(
            piece(f"ox{i}", "outer", name=f"Spare coat {i}", warmth=5)
            for i in range(15)
        ),
    ]


def _one_formal_among_many() -> list[Piece]:
    # Only one mid and one bottom fit an event, so a run of event days must
    # repeat the pair: the arranging search can never reach zero.
    casual = [
        piece(f"{slot}{i}", slot, formality=1)
        for slot in ("mid", "bottom")
        for i in range(15)
    ]
    formal = [piece(f"{slot}f", slot, formality=5) for slot in ("mid", "bottom")]
    return [*closet_of(tops=16, bottoms=0), *casual, *formal]


@pytest.mark.parametrize(
    "pieces,days",
    [
        (_big_closet(16, 16), cold_trip(31)),
        (_big_closet(16, 3), cold_trip(31)),
        (_big_closet(2, 2), cold_trip(31)),
        (
            _one_formal_among_many(),
            [
                TripDay(d.day, "weekend" if i < 20 else "event", 30, 40)
                for i, d in enumerate(cold_trip(31))
            ],
        ),
    ],
    ids=["plenty", "too few bottoms", "two of each", "forced repeats"],
)
def test_a_long_trip_plans_quickly(pieces, days):
    started = time.perf_counter()
    plan = plan_trip(pieces, days)
    assert time.perf_counter() - started < 5
    assert all(d.outfit is not None for d in plan.days)


# --- tops over the whole trip -----------------------------------------------


def tops_worn(plan) -> list[str]:
    return [o["top"] for o in outfits(plan)]


def dated(*occasions: str, start: date = START, low=65, high=75) -> list[TripDay]:
    return [
        TripDay(start + timedelta(days=i), occasion, low, high)
        for i, occasion in enumerate(occasions)
    ]


def test_a_linen_top_on_a_cold_day_waits_like_any_unsuitable_top():
    pieces = [
        *closet_of(tops=2, bottoms=2),
        piece("x", "top", name="Aaa tee", material="linen"),
    ]
    plan = plan_trip(pieces, trip(4, low=20, high=35))
    assert tops_worn(plan) == ["t0", "t1", "t0", "t1"]


def test_a_versatile_top_is_kept_for_the_days_only_it_suits():
    pieces = [
        *closet_of(tops=0, bottoms=4),
        piece("A", "top", name="Aaa shirt", formality=3),
        piece("B", "top", name="Test tee", formality=1),
        *(
            piece(f"g{i}", "top", name=f"Print {i}", formality=5, graphic=True)
            for i in range(3)
        ),
    ]
    plan = plan_trip(pieces, dated("office", "office", "event", "event"))
    assert tops_worn(plan) == ["B", "B", "A", "A"]


def test_an_early_top_choice_does_not_break_a_later_limit():
    pieces = [
        *closet_of(tops=0, bottoms=4),
        piece("t0", "top", name="Test tee 0", formality=3),
        piece("t1", "top", name="Test tee 1", formality=5),
    ]
    plan = plan_trip(pieces, dated("event", "event", "weekend", "weekend"))
    assert tops_worn(plan) == ["t1", "t1", "t0", "t0"]
    assert missed(plan) == []


def test_an_early_top_choice_does_not_break_a_limit_between_washes():
    days = dated("date", "travel", "wfh", start=date(2026, 12, 1), low=30, high=40)
    pieces = [
        *closet_of(tops=0, bottoms=4),
        piece("top0", "top", formality=5),
        piece("top1", "top", formality=2, warmth=4),
    ]
    pools = [_pool_ids(pieces, d, "top") for d in days]
    assert pools == [["top1", "top0"], ["top1"], ["top1"]]
    plan = plan_trip(pieces, days, laundry_every=2)
    assert tops_worn(plan) == ["top0", "top1", "top1"]
    assert missed(plan, 2) == []


def _top_cost(
    choice: Sequence[str | None],
    days: list[TripDay],
    by_id: dict[str, Piece],
    laundry_every: int | None,
) -> tuple[int, int]:
    """(wears over the limit, wears of an unsuitable top)."""
    wears: dict[str, tuple[int, date]] = {}
    over = unsuitable = 0
    for pid, day in zip(choice, days, strict=True):
        assert pid is not None
        count, last = wears.get(pid, (0, day.day))
        if laundry_every is not None and (day.day - last).days >= laundry_every:
            count = 0
        wears[pid] = (count + 1, day.day)
        over += count + 1 > 2
        top = by_id[pid]
        read = closet.WeatherRead(
            day.low, day.high, wet=False, snow=False, forecast=False, typed=True
        )
        unsuitable += bool(
            top.graphic
            or not closet.in_season(top, day.day.month)
            or closet.clearly_out_of_season(top, read)
        )
    return over, unsuitable


def _random_top_case(seed: int) -> tuple[list[Piece], list[TripDay]]:
    rng = random.Random(seed)
    pieces = closet_of(tops=0, bottoms=4)
    for i in range(rng.randint(2, 4)):
        pieces.append(
            piece(
                f"t{i}",
                "top",
                formality=rng.randint(1, 5),
                graphic=rng.random() < 0.2,
                seasons=rng.choice([(), (), (), (12, 1), (6, 7)]),
                material=rng.choice([None, None, None, "linen"]),
            )
        )
    start = date(2026, rng.choice([6, 12]), 1)
    occasions = ["weekend", "office", "event", "wfh", "date", "travel"]
    days = [
        TripDay(
            start + timedelta(days=i),
            rng.choice(occasions),
            *rng.choice([(30, 40), (65, 75)]),
        )
        for i in range(rng.randint(2, 6))
    ]
    return pieces, days


@pytest.mark.parametrize("laundry_every", [None, 1, 2, 3, 4])
def test_the_tops_are_as_good_as_any_choice_from_the_pools(laundry_every):
    worse_than_free = 0
    for seed in range(250):
        pieces, days = _random_top_case(seed)
        by_id = {p.id: p for p in pieces}
        pools = [_pool_ids(pieces, d, "top") for d in days]
        dressed = [d for d, pool in zip(days, pools, strict=True) if pool != [None]]
        best = min(
            _top_cost(choice, dressed, by_id, laundry_every)
            for choice in itertools.product(*(p for p in pools if p != [None]))
        )
        plan = plan_trip(pieces, days, laundry_every=laundry_every)
        choice = [d.outfit and dict(d.outfit.pieces).get("top") for d in plan.days]
        got = _top_cost(
            [top.id for top in choice if top], dressed, by_id, laundry_every
        )
        assert got == best, (seed, tops_worn(plan))
        worse_than_free += best != (0, 0)
    assert worse_than_free > 20  # some closets are short


def _long_early_choice() -> tuple[list[Piece], list[TripDay]]:
    # "A" suits every day and ranks first; the event days at the end suit only
    # it, so it must stay off all 29 weekend days before them.
    pieces = [
        *closet_of(tops=0, bottoms=20),
        piece("A", "top", name="Aaa shirt", formality=3),
        *(
            piece(f"w{i:02d}", "top", name=f"Test tee {i:02d}", formality=1)
            for i in range(15)
        ),
        *(
            piece(f"g{i}", "top", name=f"Print {i}", formality=5, graphic=True)
            for i in range(3)
        ),
    ]
    return pieces, dated(*["weekend"] * 29, "event", "event")


@pytest.mark.parametrize("laundry_every", [None, 40, 30])
def test_a_long_trip_changes_an_early_top_choice(laundry_every):
    pieces, days = _long_early_choice()
    started = time.perf_counter()
    plan = plan_trip(pieces, days, laundry_every=laundry_every)
    assert time.perf_counter() - started < 5
    worn_tops = tops_worn(plan)
    assert worn_tops[-2:] == ["A", "A"]
    assert all(t.startswith("w") for t in worn_tops[:-2])
    assert missed(plan, laundry_every) in ([], [("bottom", 2)])


@pytest.mark.parametrize("laundry_every", [None, 2, 3, 5, 12])
@pytest.mark.parametrize("tops", [3, 8, 14])
def test_a_long_short_closet_plans_tops_quickly(tops, laundry_every):
    rng = random.Random(tops)
    pieces = [
        *closet_of(tops=0, bottoms=16),
        *(
            piece(
                f"t{i:02d}",
                "top",
                formality=rng.randint(1, 5),
                graphic=rng.random() < 0.2,
            )
            for i in range(tops)
        ),
    ]
    days = dated(
        *(rng.choice(["weekend", "office", "event", "date"]) for _ in range(31))
    )
    started = time.perf_counter()
    plan = plan_trip(pieces, days, laundry_every=laundry_every)
    assert time.perf_counter() - started < 5
    assert plan.gaps == ()


def test_a_broken_limit_does_not_stop_the_pair_being_varied():
    # One mid, two bottoms: b1 is matched to three days, so three is the most
    # either needs to be worn.
    pieces = [
        *closet_of(tops=6, bottoms=0),
        piece("m", "mid", name="Test fleece"),
        piece("b0", "bottom", formality=1),
        piece("b1", "bottom", formality=2),
    ]
    days = dated("weekend", "office", "weekend", "event", "weekend", low=30, high=40)
    plan = plan_trip(pieces, days)
    assert repeated_pairs(plan) == 0
    assert max(Counter(o["bottom"] for o in outfits(plan)).values()) == 3
